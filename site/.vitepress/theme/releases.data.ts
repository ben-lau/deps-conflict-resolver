import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineLoader } from 'vitepress';

interface Release {
  version: string;
  url: string;
  changes: number;
}
declare const data: Release[];
export { data };

export default defineLoader({
  watch: ['../../../CHANGELOG.md'],
  load() {
    // Preserve changelog order. Several release commit dates run backwards.
    const log = readFileSync(resolve('CHANGELOG.md'), 'utf8');
    return log
      .split(/^## /m)
      .slice(1)
      .map((section) => {
        const match = /^\[?(\d+\.\d+\.\d+[^\]\s]*)\]?(?:\((https:\/\/[^)]+)\))?/.exec(section);
        if (!match) throw new Error('Unrecognized release heading ' + section.split('\n')[0]);
        return {
          version: match[1],
          url:
            match[2] ??
            'https://github.com/ben-lau/deps-conflict-resolver/releases/tag/v' + match[1],
          changes: section.match(/^[-*] /gm)?.length ?? 0,
        };
      });
  },
});
