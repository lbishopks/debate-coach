import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Terms of Service · Debate Coach" };

const { company: CO, app: APP, state: STATE, email: EMAIL, effective: EFFECTIVE } = LEGAL;

/** Terms of Service. Plain language, but written to limit liability as far as the law allows. */
export default function Terms() {
  return (
    <div className="wrap legal">
      <p><Link href="/" className="link">← Back to the app</Link></p>
      <h1 className="screen-title">Terms of Service</h1>
      <p className="hint">Effective {EFFECTIVE}</p>

      <p>
        These Terms of Service (&quot;Terms&quot;) are a binding agreement between you and {CO}, a limited liability company
        (&quot;{CO}&quot;, &quot;we&quot;, &quot;us&quot; or &quot;our&quot;), which owns and operates {APP} (the &quot;Service&quot;), including
        its website, web app, AI features and any related services. By creating an account, ticking &quot;I agree&quot;, or using the
        Service in any way, you accept these Terms and our <Link href="/privacy">Privacy Policy</Link>. If you do not agree, do not use the Service.
      </p>
      <p className="legal-box">
        PLEASE READ SECTIONS 3 (EDUCATIONAL USE ONLY, NOT LEGAL ADVICE), 8 (NO WARRANTIES), 9 (LIMITATION OF LIABILITY), 10 (INDEMNITY) AND 14 (ARBITRATION AND CLASS ACTION
        WAIVER) CAREFULLY. THEY LIMIT OUR LIABILITY AND REQUIRE YOU TO RESOLVE DISPUTES WITH US THROUGH INDIVIDUAL ARBITRATION,
        NOT A JURY TRIAL OR CLASS ACTION.
      </p>

      <h2>1. Who may use the Service</h2>
      <p>
        You must be at least 18 years old and able to form a binding contract to use the Service. By using it you confirm that you
        are. You are responsible for keeping your login secure and for everything that happens under your account. Tell us right
        away at {EMAIL} if you think someone else has used your account. To open any account you must give
        your true full name, street address, city, state, ZIP code, phone number and email, and keep them up to date. We may
        turn off accounts with false or missing details.
      </p>

      <h2>2. What the Service is (and is not)</h2>
      <p>
        {APP} is an entertainment and practice tool that uses artificial intelligence (&quot;AI&quot;) to suggest comebacks, talking points,
        fact checks, prep sheets and similar content (&quot;AI Output&quot;) for debates on livestreams, calls, podcasts or in person.
        {" "}{APP} is not affiliated with, endorsed by or sponsored by TikTok, YouTube, X, Twitch, Discord or any other platform you
        use it with. You must follow the rules of every platform you use.
      </p>

      <h2>3. Educational use only. Not legal or professional advice</h2>
      <p className="legal-box">
        <b>THE SERVICE AND ALL AI OUTPUT ARE FOR EDUCATIONAL AND INFORMATIONAL PURPOSES ONLY.</b> Nothing in the Service is legal
        advice. {CO} is not a law firm, does not provide legal services, and is not your lawyer. Using the Service, reading AI Output,
        or emailing us does NOT create an attorney-client relationship, or any other professional, fiduciary or confidential
        relationship, between you and {CO} or anyone else. If you need legal advice, talk to a licensed attorney in your area. You use
        all information from the Service at your own risk, and to the fullest extent allowed by law, the Company Parties (defined in
        Section 8) cannot be held responsible or liable for anything you do, or do not do, based on it.
      </p>
      <p>
        AI Output is generated automatically by third-party AI models and may be inaccurate, incomplete, outdated, offensive,
        biased or misleading, even when it cites sources or sounds confident. Fact checks may be wrong. AI Output is NOT legal,
        medical, financial, religious, political, professional or any other kind of advice, and is not a statement of our views.
        You must check anything important yourself before relying on it, saying it or publishing it.
      </p>

      <h2>3A. AI Output may be wrong</h2>
      <p>
        You use AI Output entirely at your own risk. We do not check AI Output before you see it.
      </p>

      <h2>4. You are responsible for what you say and do</h2>
      <p>
        You alone are responsible for everything you type, say, record, upload or send to the Service (&quot;Your Content&quot;), and for
        everything you choose to say, post, stream or publish anywhere, including AI Output you repeat or paste. We do not control
        what you say in your debates and are not responsible for it, for how others react to it, or for any consequence of it,
        including platform bans, lost followers, lost income, disputes or legal claims.
      </p>
      <p>
        You must have the right to give us Your Content. If you capture other people&apos;s speech (for example, an opponent on a
        livestream), you are responsible for getting any consent the law requires where you and they are located, including under
        call-recording and wiretap laws.
      </p>

      <h2>5. Rules you must follow</h2>
      <p>You agree not to use the Service to:</p>
      <ul>
        <li>break any law or regulation, or help anyone else do so;</li>
        <li>threaten, harass, stalk, bully, defame or incite violence or hatred against anyone;</li>
        <li>plan, promote or carry out violence, terrorism, exploitation of children, fraud, scams or any other crime;</li>
        <li>infringe anyone&apos;s copyright, trademark, privacy or other rights;</li>
        <li>impersonate anyone or mislead people about who you are;</li>
        <li>break, overload, scrape, reverse-engineer, resell or get around the limits or security of the Service; or</li>
        <li>share your account or let anyone else use it.</li>
      </ul>
      <p>
        We may (but do not have to) monitor and review use of the Service, including Your Content and AI Output, as described in
        our <Link href="/privacy">Privacy Policy</Link>. We may report suspected illegal activity to law enforcement and share
        information with them, and we may remove content, limit, suspend or close any account at any time, with or without notice,
        for any reason or no reason, including if we believe you broke these Terms.
      </p>

      <h2>6. Plans, payments and cancellation</h2>
      <p>
        Paid plans are billed in advance each month through our payment processor (Stripe) and renew automatically until you
        cancel. You can cancel at any time in the app; your plan then stays active until the end of the period you already paid
        for. Except where the law requires otherwise, payments are non-refundable and we do not give refunds or credits for
        partial months, unused time or unused features. New accounts can start one paid trial of a plan. The trial fee shown
        before you pay is charged when the trial starts and is non-refundable. When the trial ends, the plan&apos;s monthly price
        is charged to the card you gave and renews each month until you cancel; cancel before the trial ends and you are not
        charged for the month. Trials have lower usage limits than the full plan. We may change prices, plan limits and features; price changes apply from
        your next billing period after we tell you. Plans have monthly usage limits and fair-use limits, and we may pause AI
        features at any time to protect the Service. Taxes, if any, are your responsibility.
      </p>

      <h2>7. Ownership</h2>
      <p>
        We and our licensors own the Service, its software, design, name and logos. We give you a limited, personal,
        non-transferable, revocable right to use the Service under these Terms. As between you and us, you keep any rights you
        have in Your Content, and you may use AI Output for your own debates. You give us a worldwide, royalty-free license to store,
        process, copy and use Your Content and AI Output to run, secure, improve and enforce the Service, and as described in our
        Privacy Policy. If you send us feedback or ideas, we may use them freely without paying you.
      </p>

      <h2>8. No warranties</h2>
      <p className="legal-caps">
        THE SERVICE AND ALL AI OUTPUT ARE PROVIDED &quot;AS IS&quot; AND &quot;AS AVAILABLE&quot;, WITH ALL FAULTS AND WITHOUT WARRANTIES OF ANY
        KIND. TO THE FULLEST EXTENT ALLOWED BY LAW, {CO.toUpperCase()} AND ITS MEMBERS, MANAGERS, OWNERS, OFFICERS, EMPLOYEES,
        CONTRACTORS, AGENTS, AFFILIATES, LICENSORS AND SERVICE PROVIDERS (TOGETHER, THE &quot;COMPANY PARTIES&quot;) DISCLAIM ALL WARRANTIES,
        EXPRESS OR IMPLIED, INCLUDING ANY WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT,
        ACCURACY, AND ANY WARRANTIES ARISING FROM COURSE OF DEALING OR USAGE. WE DO NOT PROMISE THAT THE SERVICE WILL WORK WITHOUT
        INTERRUPTION OR ERRORS, BE SECURE, WORK DURING A LIVE DEBATE, OR THAT YOU WILL WIN ANY DEBATE OR GAIN ANY FOLLOWERS OR INCOME.
      </p>

      <h2>9. Limitation of liability</h2>
      <p className="legal-caps">
        TO THE FULLEST EXTENT ALLOWED BY LAW: (A) NONE OF THE COMPANY PARTIES WILL BE LIABLE TO YOU OR ANYONE ELSE FOR ANY INDIRECT,
        INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY OR PUNITIVE DAMAGES, OR FOR ANY LOSS OF PROFITS, INCOME, FOLLOWERS, REPUTATION,
        DATA OR GOODWILL, OR FOR ANY PLATFORM BAN, ARISING FROM OR RELATED TO THE SERVICE, AI OUTPUT, YOUR CONTENT, OR THE CONDUCT OF
        YOU, OTHER USERS OR ANY THIRD PARTY, EVEN IF WE WERE TOLD SUCH DAMAGES WERE POSSIBLE; AND (B) THE TOTAL LIABILITY OF ALL
        COMPANY PARTIES TOGETHER FOR ALL CLAIMS OF ANY KIND RELATED TO THE SERVICE OR THESE TERMS WILL NOT EXCEED THE GREATER OF (1)
        THE AMOUNT YOU PAID US IN THE 12 MONTHS BEFORE THE EVENT GIVING RISE TO THE CLAIM, OR (2) ONE HUNDRED U.S. DOLLARS (US$100).
        THESE LIMITS APPLY TO EVERY THEORY OF LIABILITY (CONTRACT, TORT INCLUDING NEGLIGENCE, STATUTE OR OTHERWISE) AND EVEN IF A REMEDY
        FAILS OF ITS ESSENTIAL PURPOSE. SOME PLACES DO NOT ALLOW SOME OF THESE EXCLUSIONS OR LIMITS; THERE, THEY APPLY ONLY AS FAR AS
        THE LAW ALLOWS, AND NOTHING IN THESE TERMS LIMITS LIABILITY THAT CANNOT BE LIMITED BY LAW.
      </p>
      <p>
        No member, manager, owner, officer, employee or agent of {CO} has any personal liability to you in connection with the
        Service. Any claim may be brought only against {CO} itself.
      </p>

      <h2>10. Indemnity</h2>
      <p>
        You will defend, indemnify and hold harmless the Company Parties from and against any claims, demands, losses, damages,
        fines, penalties, costs and expenses (including reasonable attorneys&apos; fees) that arise from or relate to: Your Content;
        anything you say, stream, post or publish (including AI Output you use); your use or misuse of the Service; your breach of
        these Terms; or your violation of any law or anyone else&apos;s rights. We may take over the defense of any such claim, and you
        will cooperate with us.
      </p>

      <h2>11. Other users and third parties</h2>
      <p>
        We are not responsible for the conduct of other users, debate opponents, streaming platforms, or third-party services
        (including AI, speech-to-text, payment, login and hosting providers). To the fullest extent allowed by law, you release the
        Company Parties from all claims related to disputes between you and any other user or third party. If you are a California
        resident, you waive California Civil Code Section 1542, which says: &quot;A general release does not extend to claims that the
        creditor or releasing party does not know or suspect to exist in his or her favor at the time of executing the release and
        that, if known by him or her, would have materially affected his or her settlement with the debtor or released party.&quot;
      </p>

      <h2>12. Ending your use</h2>
      <p>
        You may stop using the Service and close your account at any time. We may suspend or end your access at any time. Sections
        3, 3A, 4, 7 through 11 and 13 through 16 survive after these Terms end.
      </p>

      <h2>13. Governing law</h2>
      <p>
        These Terms and any dispute related to them or the Service are governed by the laws of the State of {STATE}, USA, without
        regard to its conflict-of-laws rules, and by the Federal Arbitration Act. Subject to Section 14, any court case must be
        brought only in the state or federal courts located in {STATE}, and you and we consent to their jurisdiction.
      </p>

      <h2>14. Arbitration and class action waiver</h2>
      <p>
        <b>Please read this carefully.</b> You and {CO} agree that any dispute, claim or controversy arising out of or relating to
        these Terms or the Service (a &quot;Dispute&quot;) will be resolved by final, binding arbitration on an individual basis, and not in
        court, except that either of us may (a) bring an individual claim in small-claims court if it qualifies, and (b) ask a court
        to stop infringement or misuse of intellectual property or of the Service.
      </p>
      <p>
        Before starting arbitration, the party with the Dispute must send the other a written notice describing it, and both must
        try in good faith to resolve it for 30 days. Notices to us go to {EMAIL}. Arbitration will be run by the American Arbitration
        Association (AAA) under its Consumer Arbitration Rules, before one arbitrator, and may be held by video or phone or in
        {" "}{STATE}. Fees are paid as those rules provide. The arbitrator may award the same individual relief a court could, but only
        for you individually.
      </p>
      <p className="legal-caps">
        YOU AND {CO.toUpperCase()} EACH WAIVE THE RIGHT TO A JURY TRIAL AND THE RIGHT TO BRING OR TAKE PART IN ANY CLASS, COLLECTIVE,
        CONSOLIDATED OR REPRESENTATIVE ACTION OR ARBITRATION. CLAIMS MAY BE BROUGHT ONLY IN AN INDIVIDUAL CAPACITY.
      </p>
      <p>
        If the class action waiver is found unenforceable for a claim, that claim must go to court (as in Section 13) and not to
        arbitration. You may opt out of this arbitration agreement by emailing {EMAIL} within 30 days after you first accept these
        Terms, with your name, account email and a clear statement that you opt out.
      </p>
      <p>
        Any claim must be brought within one (1) year after it arose, or it is permanently barred, to the extent the law allows.
      </p>

      <h2>15. Changes</h2>
      <p>
        We may change these Terms at any time. When we do, we will update the date at the top and ask you to accept the new Terms
        in the app. If you keep using the Service after that, you accept the changes. We may change or stop any part of the Service
        at any time without liability.
      </p>

      <h2>16. General</h2>
      <p>
        These Terms and the Privacy Policy are the entire agreement between you and us about the Service. If any part is found
        unenforceable, it will be enforced to the maximum extent possible and the rest stays in effect. Our failure to enforce a
        right is not a waiver. You may not transfer these Terms; we may transfer them, for example in a sale or merger. We are not
        liable for delays or failures caused by events outside our reasonable control. Nothing in these Terms creates a partnership,
        employment or agency relationship.
      </p>

      <h2>17. Contact</h2>
      <p>{CO} · {EMAIL}</p>
    </div>
  );
}
