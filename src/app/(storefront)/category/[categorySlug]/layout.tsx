import { requireCategoryPage } from "@/server/page-exists";

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ categorySlug: string }> }) {
  await requireCategoryPage((await params).categorySlug);
  return children;
}
