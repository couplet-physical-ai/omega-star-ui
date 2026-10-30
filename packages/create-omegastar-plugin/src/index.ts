// owned by T-14
// The scaffolder behind `npm create @exowatt/omegastar-plugin`, callable from code too.

export interface ScaffoldOptions {
  /** Plugin id (`exowatt.my-plugin`); default from the directory name. */
  id?: string;
  /** Display name; default from the id. */
  name?: string;
  /** Config API slug the template's `apis/<slug>.json` declares; default from the id. */
  api?: string;
}

/** Writes the template into `dir` and returns the files it created (relative paths). */
export async function scaffold(dir: string, opts: ScaffoldOptions = {}): Promise<string[]> {
  void opts;
  throw new Error(`scaffold: not implemented yet (T-14), would create ${dir}`);
}
