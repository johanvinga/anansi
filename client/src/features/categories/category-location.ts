export function categoryLocation(categoryId: string | null, search: string) {
  return {
    pathname: categoryId ? `/categories/${categoryId}` : "/categories",
    search,
  };
}
