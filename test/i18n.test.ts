import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ar } from '../src/i18n/ar.ts';
import { bn } from '../src/i18n/bn.ts';
import { de } from '../src/i18n/de.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { fr } from '../src/i18n/fr.ts';
import { hi } from '../src/i18n/hi.ts';
import { pt } from '../src/i18n/pt.ts';
import { ru } from '../src/i18n/ru.ts';
import { sr } from '../src/i18n/sr.ts';
import { ur } from '../src/i18n/ur.ts';
import { zh } from '../src/i18n/zh.ts';

const LANGS: Record<string, Record<string, string>> = { ar, bn, de, es, fr, hi, pt, ru, sr, ur, zh };
const EN: Record<string, string> = en;

/** The text with every `{name}` and nothing else, so a translation can be checked against the English. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const base = (key: string) => key.split('|')[0]!;
const plain = Object.keys(EN).filter((k) => !k.includes('|'));
const plurals = Object.keys(EN).filter((k) => k.includes('|'));

for (const [code, dict] of Object.entries(LANGS)) {
  test(`${code}: every English text is translated`, () => {
    const missing = plain.filter((k) => !(k in dict));
    assert.deepEqual(missing, [], `${code} is missing ${missing.length} texts`);
  });

  test(`${code}: nothing is left over from a text that was renamed or removed`, () => {
    const stale = Object.keys(dict).filter((k) => !(base(k) in EN));
    assert.deepEqual(stale, [], `${code} has texts English no longer has`);
  });

  test(`${code}: the same {placeholders} as the English, and no text left empty`, () => {
    for (const [key, text] of Object.entries(dict)) {
      assert.notEqual(text.trim(), '', `${code} "${key}" is empty`);
      // A plural form can leave out the count when the wording says it ("one lesson"), so only forms
      // that use a name English does not have are wrong.
      const allowed = new Set(placeholders(base(key)));
      for (const p of placeholders(text)) assert.ok(allowed.has(p), `${code} "${key}" uses {${p}}, which the English text does not`);
      if (!key.includes('|')) assert.deepEqual(placeholders(text), placeholders(EN[key] ?? ''), `${code} "${key}" has different {placeholders}`);
    }
  });

  test(`${code}: plural forms are only for forms the language uses, and the singular is written where there is one`, () => {
    const categories = new Set(new Intl.PluralRules(code).resolvedOptions().pluralCategories);
    for (const key of Object.keys(dict).filter((k) => k.includes('|'))) {
      const form = key.split('|')[1]!;
      assert.ok(categories.has(form as Intl.LDMLPluralRule), `${code} "${key}": ${code} has no "${form}" form`);
    }
    if (categories.has('one')) {
      const missing = plurals.filter((k) => k.endsWith('|one') && !(k in dict));
      assert.deepEqual(missing, [], `${code} has no singular for these`);
    }
  });
}
