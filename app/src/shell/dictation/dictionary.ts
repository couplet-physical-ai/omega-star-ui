import { correctDictation } from "./correct";
import { compileDictionary, type Dictionary, type HubVocabulary, type UserWord } from "./vocabulary";

/** Compile user terms and optional phi-remote vocabulary with the built-in seed and sound matcher. */
export function createDictationDictionary(
  terms: readonly string[] = [],
  hubs: HubVocabulary[] = [],
  userWords: UserWord[] = [],
): Dictionary {
  const seen = new Set(userWords.map((word) => word.text.trim().toLowerCase()));
  const words: UserWord[] = [...userWords];
  for (const text of terms) {
    const value = text.trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    words.push({ text: value, heardAs: [] });
  }
  return compileDictionary({ words, hubs });
}

/** Apply the ported post-corrector; non-English dictation keeps sound-alike words as heard. */
export function correctTranscript(text: string, dictionary: Dictionary, language?: string): string {
  const english = !language || language.toLowerCase().startsWith("en");
  return correctDictation(text, dictionary, { english });
}
