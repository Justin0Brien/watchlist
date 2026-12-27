export type TagMatch = "all" | "any";
export const exclusiveTag = (tag: string) =>
  ["status", "decade"].includes(tag.split(":")[0]);
export function toggleFilterTag(current: string[], tag: string) {
  current = normaliseFilterTags(current);
  if (current.includes(tag)) return current.filter((value) => value !== tag);
  const group = tag.split(":")[0];
  return [
    ...current.filter(
      (value) => !exclusiveTag(tag) || value.split(":")[0] !== group,
    ),
    tag,
  ];
}
export function matchFilterTags(
  tags: string[],
  selected: string[],
  mode: TagMatch,
) {
  const exclusive = selected.filter(exclusiveTag);
  const other = selected.filter((tag) => !exclusiveTag(tag));
  return (
    exclusive.every((tag) => tags.includes(tag)) &&
    (!other.length ||
      (mode === "any"
        ? other.some((tag) => tags.includes(tag))
        : other.every((tag) => tags.includes(tag))))
  );
}

export function normaliseFilterTags(tags: string[]) {
  return tags.filter(
    (tag, index) =>
      !exclusiveTag(tag) ||
      !tags
        .slice(index + 1)
        .some((other) => other.split(":")[0] === tag.split(":")[0]),
  );
}
