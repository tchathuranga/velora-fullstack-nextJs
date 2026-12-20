import { requireStorePage } from "@/server/page-exists";

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ storeSlug: string }> }) {
  await requireStorePage((await params).storeSlug);
  return children;
}
