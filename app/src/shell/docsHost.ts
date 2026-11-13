// What the shell hands the lazy Docs chunks at startup. A leaf: importing it from Docs pulls no first-load module
// into a new chunk combination (Rolldown re-splits shared chunks when a lazy chunk imports part of one).

let owner: () => string | null = () => null;

/** The signed-in person's id (Docs keeps one disk cache per person), or null before sign-in and in tests. */
export const docsOwner = (): string | null => owner();

export const setDocsOwner = (f: () => string | null) => void (owner = f);
