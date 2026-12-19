import {
  type AssertExactDictionary,
  type FlattenDictionaryKeys,
  registerTranslations,
} from "@openrin/i18n";
import { mediaShelfDict as enDict } from "./dictionaries/en.ts";
import { mediaShelfDict as jaDict } from "./dictionaries/ja.ts";
import { mediaShelfDict as zhCNDict } from "./dictionaries/zh-CN.ts";
import { mediaShelfDict as zhTWDict } from "./dictionaries/zh-TW.ts";

type _ExactZhCN = AssertExactDictionary<typeof enDict, typeof zhCNDict>;
type _ExactZhTW = AssertExactDictionary<typeof enDict, typeof zhTWDict>;
type _ExactJa = AssertExactDictionary<typeof enDict, typeof jaDict>;
void (null as unknown as _ExactZhCN | _ExactZhTW | _ExactJa);

export type MediaShelfTranslationKey = FlattenDictionaryKeys<typeof enDict>;

type MediaShelfKeyMap = {
  readonly [K in MediaShelfTranslationKey]: true;
};

declare module "@openrin/i18n" {
  interface I18nKeyRegistry extends MediaShelfKeyMap {}
}

let registered = false;

export function registerMediaShelfI18n(): void {
  if (registered) return;
  registered = true;
  registerTranslations("en", enDict);
  registerTranslations("zh-CN", zhCNDict);
  registerTranslations("zh-TW", zhTWDict);
  registerTranslations("ja", jaDict);
}

export const MEDIA_SHELF_DICTIONARIES = {
  en: enDict,
  "zh-CN": zhCNDict,
  "zh-TW": zhTWDict,
  ja: jaDict,
} as const;
