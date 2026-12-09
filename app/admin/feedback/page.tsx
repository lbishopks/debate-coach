import { redirect } from "next/navigation";

// The feedback page now lives inside the control panel.
export default function FeedbackAdmin() {
  redirect("/admin?tab=feedback");
}
