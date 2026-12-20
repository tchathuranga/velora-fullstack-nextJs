import { requireProductPage } from "@/server/page-exists";

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ productId: string }> }) {
  await requireProductPage((await params).productId);
  return children;
}
