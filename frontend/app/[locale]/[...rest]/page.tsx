import { notFound } from "next/navigation";

/** Unknown addresses, so that they get the translated page inside the app. */
export default function UnknownPage() {
  notFound();
}
