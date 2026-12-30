// Shared with the file editor, which has no Sheet, Parser or live catalog.
export const getItemReference = ent => ent?.name ? {name: ent.name, source: ent.source || ""} : null;
export const packItemUid = ent => ent?.name ? `${ent.name}|${ent.source || ""}` : null;
