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

const withWorklet = new WeakSet<AudioContext>();

export class DeepgramListener {
  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private wanted = false;
  private retries = 0;

  constructor(private h: Handlers) {}


  async start(ctx: AudioContext) {
    this.wanted = true;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
    });
    this.ctx = ctx;
    await this.ctx.resume();
    if (!withWorklet.has(this.ctx)) {
      // The same audio context is reused between listens; the worklet can only be added once.
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
      await this.ctx.audioWorklet.addModule(url);
      withWorklet.add(this.ctx);
    }
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "pcm");
    this.node.port.onmessage = (e) => {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(e.data as ArrayBuffer);
    };
    src.connect(this.node);
    await this.connect();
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
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    // The audio context belongs to the page (kept so the next listen needs no new tap).
    this.ws = null;
    this.node = null;
    this.stream = null;
    this.ctx = null;
  }
}
