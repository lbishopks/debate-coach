import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy Policy · Debate Coach" };

const { company: CO, app: APP, email: EMAIL, effective: EFFECTIVE, logDays: DAYS } = LEGAL;
const months = DAYS % 30 === 0 ? `${DAYS / 30} months (${DAYS} days)` : `${DAYS} days`;

/** Privacy Policy: what we collect, the debate log the owner can read, and reporting to authorities. */
export default function Privacy() {
  return (
    <div className="wrap legal">
      <p><Link href="/" className="link">← Back to the app</Link></p>
      <h1 className="screen-title">Privacy Policy</h1>
      <p className="hint">Effective {EFFECTIVE}</p>

      <p>
        This Privacy Policy explains how {CO} (&quot;we&quot;, &quot;us&quot;) collects, uses, keeps and shares information when you use
        {" "}{APP} (the &quot;Service&quot;). It is part of our <Link href="/terms">Terms of Service</Link>. By using the Service you agree to it.
      </p>

      <p className="legal-box">
        <b>The short version:</b> we save what you send to the AI (what you type, transcripts of what is said, topics) and what
        the AI answers. Our team can read these logs. We keep them for {months}, then delete them automatically. If we see
        something that looks illegal or dangerous, we may report it to the police or other authorities. We do not sell your
        information.
      </p>

      <h2>1. What we collect</h2>
      <ul>
        <li><b>Account details:</b> your email and login details, handled by our login provider (Clerk).</li>
        <li><b>Contact details:</b> your full name, street address, city, state, ZIP code, phone number and email. You must give these to open any account.</li>
        <li><b>Your email choice:</b> whether you agreed to get offer emails from us, and when you changed that choice.</li>
        <li><b>Payment details:</b> your plan and payment status. Card details are collected and kept by our payment processor (Stripe); we never see or store your full card number.</li>
        <li>
          <b>Debate content (&quot;Debate Logs&quot;):</b> everything you send to the AI features and everything they send back. That includes
          text you type, transcripts of speech the app hears while listening (yours and other people&apos;s, such as opponents),
          debate topics and sides, fact-check claims, prep notes, and the AI&apos;s comebacks, answers, fact checks, sheets and scorecards.
        </li>
        <li><b>Your saved history and settings:</b> past debates, bookmarks and preferences you save in the app.</li>
        <li><b>Usage and device information:</b> what features you use and how much, AI cost, IP address, browser type, and the date and time of requests. We use this for plan limits, billing, preventing abuse and keeping the Service running.</li>
        <li>
          <b>Visit information (everyone who opens the site, with or without an account):</b> your IP address, the approximate
          location our hosting provider works out from it (city, state and country), your device and browser type, the pages you
          open and when, and the link or website that brought you here. A cookie with a random visitor ID connects your visits
          from the same browser. If you sign up or log in, these visit records are linked to your account. We use this to see how
          people find and use the site, measure our ads, and prevent abuse.
        </li>
        <li><b>Feedback:</b> thumbs up/down and anything you tell us.</li>
        <li><b>Proof of agreement:</b> when you accepted these policies, the version, your IP address and browser.</li>
      </ul>
      <p>
        <b>Audio:</b> when you turn on listening, your microphone audio is sent to a speech-to-text service (Deepgram, or your
        browser&apos;s own speech service) to be turned into text. We do not store audio recordings; we store the text transcript as
        part of the Debate Logs when it is sent to the AI.
      </p>

      <h2>2. Debate Logs: monitoring and review</h2>
      <p>
        We keep Debate Logs on our servers separately from your own history. Deleting your history in the app does not delete
        Debate Logs. The owner of {APP} and people working for us may read them to run, secure and improve the Service, handle
        support, investigate abuse, enforce our Terms, and meet legal duties. You should not send anything through the Service
        that you want to keep private from us.
      </p>

      <h2>3. Reporting illegal activity</h2>
      <p>
        If we believe in good faith that content or activity on the Service involves illegal activity, a threat to anyone&apos;s
        safety, exploitation of a child, or a violation of our Terms, we may report it, and share the related Debate Logs,
        account details and other information, with law enforcement, government agencies or other appropriate authorities,
        without notice to you. We also share information when required by law, subpoena, court order or other legal process,
        or to protect the rights, property or safety of {CO}, our users or the public.
      </p>

      <h2>4. How we use information</h2>
      <ul>
        <li>to provide the Service, including sending your content to AI models to get answers;</li>
        <li>to run accounts, plans, usage limits and billing;</li>
        <li>to monitor for, investigate and prevent abuse, fraud, illegal activity and security problems;</li>
        <li>to fix problems and improve the Service and its answers;</li>
        <li>to contact you about your account, changes and support;</li>
        <li>
          to send you offers, discounts and news about {APP} by email, if you ticked the box for that when you signed up. Every
          offer email has an unsubscribe link, and you can also email {EMAIL} to stop them. Unsubscribing does not stop emails
          about your account; and
        </li>
        <li>to comply with the law and enforce our Terms.</li>
      </ul>

      <h2>5. Who we share it with</h2>
      <p>We do not sell your personal information and we do not share it for advertising. We share it only:</p>
      <ul>
        <li>
          <b>With service providers</b> that run parts of the Service for us, under their own terms and privacy policies:
          Anthropic (AI models), Deepgram (speech to text), Clerk (login), Stripe (payments), Upstash (data storage), Resend
          (sending email) and Vercel (hosting). Your debate content is sent to the AI and speech providers so they can process it.
        </li>
        <li><b>With authorities</b>, as described in Section 3.</li>
        <li><b>In a business transfer</b>, such as a merger, sale or reorganization, to the new owner.</li>
        <li><b>With your permission</b>, or when you choose to share something yourself.</li>
      </ul>

      <h2>6. How long we keep it</h2>
      <ul>
        <li><b>Debate Logs:</b> {months}, then deleted automatically, unless we need to keep specific records longer for an investigation, a report to authorities, a legal claim or a legal duty.</li>
        <li><b>Your saved history:</b> as long as your plan keeps it, or until you delete it or your account.</li>
        <li><b>Usage counters and IP records for limits:</b> about 40 days.</li>
        <li><b>Visit records (IP address, approximate location, device, pages):</b> 90 days. Daily visit totals with no personal details are kept longer.</li>
        <li><b>Account, billing and agreement records:</b> as long as your account is open and afterwards as long as the law or our legitimate business needs require.</li>
      </ul>

      <h2>7. Your choices and rights</h2>
      <p>
        You can see and delete your saved history in the app, and cancel your plan at any time. To ask for a copy of your
        information, a correction, or deletion of your account, email {EMAIL}. We will respond as the law in your area requires.
        We may keep information we must keep by law or for safety, fraud prevention, or legal claims, including Debate Logs until
        they expire. Depending on where you live, you may have more rights (for example under California or other U.S. state
        privacy laws or the GDPR); you can use them by emailing us, and we will not treat you differently for doing so.
      </p>

      <h2>8. Cookies and storage in your browser</h2>
      <p>
        We use cookies needed to keep you logged in, and your browser&apos;s storage to save settings and recent items on your device.
        We also set our own cookies with a random visitor ID (so we can tell your visits apart from other people&apos;s) and
        that remember which link or website first brought you here (for example an ad or a post),
        and we link them to your account when you sign up, so we know which of our ads and posts work. We do not share them with
        advertisers, and we do not use advertising cookies.
      </p>

      <h2>9. Security</h2>
      <p>
        We use reasonable safeguards, but no system is completely secure, and we cannot guarantee the security of your information.
      </p>

      <h2>10. Age limit</h2>
      <p>
        The Service is only for people 18 and older. We do not knowingly collect information from anyone under 18. If you believe a
        minor has used the Service, email {EMAIL} and we will delete their account.
      </p>

      <h2>11. Where information is processed</h2>
      <p>We are based in the United States and our providers process information in the United States and possibly elsewhere.</p>

      <h2>12. Changes</h2>
      <p>
        We may update this policy. We will change the date at the top and, for important changes, ask you to accept it again in the app.
      </p>

      <h2>13. Contact</h2>
      <p>{CO} · {EMAIL}</p>
    </div>
  );
}
