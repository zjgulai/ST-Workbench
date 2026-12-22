import { redirect } from "next/navigation";
import { DEFAULT_AUTHENTICATED_ROUTE } from "@/lib/navigation";

export default function RootPage() {
  redirect(DEFAULT_AUTHENTICATED_ROUTE);
}
