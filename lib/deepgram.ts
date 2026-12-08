// Browser side: streams the microphone to Deepgram and reports finished phrases with a speaker number.

export type Segment = { speaker: number; text: string };

type Handlers = {
  onSegments: (segs: Segment[]) => void;
  onInterim: (text: string) => void;
  onError: (msg: string) => void;
  getToken: () => Promise<string | null>;
};

type Word = { word: string; punctuated_word?: string; speaker?: number };

const WORKLET = `
class Pcm extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(4096); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        const s = Math.max(-1, Math.min(1, ch[i]));
        this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.n === this.buf.length) {
          this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
          this.buf = new Int16Array(4096);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("pcm", Pcm);
`;

export class DeepgramListener {
  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private wanted = false;
  private retries = 0;
  // Silence skipping: Deepgram bills for the audio we send, so quiet stretches aren't sent.
  private noise = 0.004; // running estimate of the room's background level
  private lastLoud = 0;
  private preroll: ArrayBuffer[] = [];
  private keepAlive: ReturnType<typeof setInterval> | null = null;
  private lastSent = 0;
  private primeUntil = 0; // Deepgram needs real audio first on each new connection

  constructor(private h: Handlers) {}

  async start(ctx: AudioContext) {
    this.wanted = true;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
    });
    this.ctx = ctx;
    await this.ctx.resume();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await this.ctx.audioWorklet.addModule(url);
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "pcm");
    this.node.port.onmessage = (e) => this.onAudio(e.data as ArrayBuffer);
    // Deepgram closes a stream after ~10 s without data, so ping it while we skip silence.
    this.keepAlive = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN && Date.now() - this.lastSent > 4000) {
        this.ws.send(JSON.stringify({ type: "KeepAlive" }));
        this.lastSent = Date.now();
      }
    }, 2000);
    src.connect(this.node);
    await this.connect();
  }

  /** Sends speech, skips silence. Keeps ~0.4 s before speech starts so no first word is cut. */
  private onAudio(buf: ArrayBuffer) {
    const pcm = new Int16Array(buf);
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += (pcm[i] / 0x8000) ** 2;
    const level = Math.sqrt(sum / pcm.length);
    const now = Date.now();
    const loud = level > Math.max(0.006, this.noise * 2.5);
    if (loud) this.lastLoud = now;
    else this.noise = this.noise * 0.97 + level * 0.03; // learn the quiet level only from quiet audio
    // Keep sending for 1.5 s after the last sound, so endings and short pauses are heard.
    const speaking = now - this.lastLoud < 1500 || now < this.primeUntil;
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    if (!speaking) {
      this.preroll.push(buf);
      if (this.preroll.length > 5) this.preroll.shift();
      return;
    }
    for (const b of this.preroll) this.ws.send(b);
    this.preroll = [];
    this.ws.send(buf);
    this.lastSent = now;
  }

  private async connect() {
    const token = await this.h.getToken();
    if (!token) {
      this.h.onError("Couldn't start the speaker-aware listening.");
      return;
    }
    const params = new URLSearchParams({
      model: "nova-3",
      language: "en",
      encoding: "linear16",
      sample_rate: String(this.ctx!.sampleRate),
      channels: "1",
      smart_format: "true",
      interim_results: "true",
      endpointing: "300",
      diarize_model: "latest",
    });
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, ["bearer", token]);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      this.retries = 0;
      // Send the first second of audio even if it's quiet: keepalives alone don't open a stream.
      this.primeUntil = Date.now() + 1000;
    };
    ws.onmessage = (ev) => {
      let msg: {
        type?: string;
        is_final?: boolean;
        channel?: { alternatives?: { transcript: string; words?: Word[] }[] };
      };
      try {
        msg = JSON.parse(ev.data as string);
      } catch {
        return;
      }
      if (msg.type !== "Results") return;
      const alt = msg.channel?.alternatives?.[0];
      if (!alt) return;
      if (!msg.is_final) {
        this.h.onInterim(alt.transcript);
        return;
      }
      this.h.onInterim("");
      // Group consecutive words by speaker.
      const segs: Segment[] = [];
      for (const w of alt.words ?? []) {
        const sp = w.speaker ?? 0;
        const text = w.punctuated_word ?? w.word;
        const last = segs.at(-1);
        if (last && last.speaker === sp) last.text += " " + text;
        else segs.push({ speaker: sp, text });
      }
      if (segs.length) this.h.onSegments(segs);
    };
    ws.onclose = () => {
      if (!this.wanted) return;
      // Reconnect a few times if the connection drops.
      if (this.retries++ < 5) setTimeout(() => this.wanted && this.connect(), 1000 * this.retries);
      else this.h.onError("Lost the listening connection. Tap Resume.");
    };
    this.ws = ws;
  }

  stop() {
    this.wanted = false;
    try {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "CloseStream" }));
      this.ws?.close();
    } catch {
      /* ignore */
    }
    if (this.keepAlive) clearInterval(this.keepAlive);
    this.keepAlive = null;
    this.preroll = [];
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.ws = null;
    this.node = null;
    this.stream = null;
    this.ctx = null;
  }
}
