import { join } from 'node:path';
import semver from 'semver';
import { describe, expect, it, vi } from 'vitest';
import { groupRangesByCompatibility } from '../../src/core/alias-version-planner';
import type { PhysicalPeerRequest } from '../../src/core/planning-types';
import { findBestVersion } from '../../src/utils/semver';

function rangeRequest(name: string, requiredRange: string): PhysicalPeerRequest {
  return {
    path: [name],
    packagePath: join('/test/project/node_modules', name),
    requiredRange,
  };
}

function reference(requests: PhysicalPeerRequest[], versions: string[]): PhysicalPeerRequest[][] {
  const groups: PhysicalPeerRequest[][] = [];
  const ordered = requests
    .map((request, index) => ({
      request,
      index,
      count: versions.filter((version) =>
        semver.satisfies(version, request.requiredRange, { includePrerelease: false }),
      ).length,
    }))
    .sort((a, b) => a.count - b.count || a.index - b.index);
  for (const { request } of ordered) {
    const target = groups.find(
      (group) =>
        findBestVersion(
          versions,
          [...group, request].map((entry) => entry.requiredRange),
        ) !== null,
    );
    if (target) target.push(request);
    else if (findBestVersion(versions, [request.requiredRange]) !== null) groups.push([request]);
  }
  return groups;
}

describe('Alias version compatibility grouping', () => {
  it('evaluates a repeated range only once for the current version set', () => {
    const requests = Array.from({ length: 20 }, (_, index) =>
      rangeRequest('consumer-' + index, '^2'),
    );
    const versions = Array.from({ length: 60 }, (_, index) => '2.0.' + index);
    const matches = vi.spyOn(semver, 'satisfies');
    try {
      expect(groupRangesByCompatibility(requests, versions)).toEqual([requests]);
      expect(matches).toHaveBeenCalledTimes(versions.length);
    } finally {
      matches.mockRestore();
    }
  });

  it('preserves reference grouping order across duplicate, invalid and prerelease inputs', () => {
    const ranges = [
      '',
      '*',
      '^1',
      '^2',
      '^3',
      '>=1 <3',
      '>=2 <=3.1.0',
      '1.0.0 || 2.0.0',
      '2.0.0 || 3.0.0',
      '1.0.0 || 3.0.0',
      '^9',
      'invalid',
      '^2.0.0-beta.1',
      '=2.0.0-beta.1',
      '1 - 2',
      '2.x',
    ];
    const versions = [
      '1.0.0',
      '1.0.0',
      '1.1.0',
      '2.0.0',
      '2.1.0',
      '2.0.0-beta.1',
      '2.0.0-beta.2',
      '3.0.0',
      '3.1.0',
      '4.0.0',
      'invalid',
    ];
    let state = 251114;
    const rand = (max: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % max;
    };
    for (let index = 0; index < 500; index++) {
      const available = versions.filter(() => rand(3) > 0);
      const requests = Array.from({ length: rand(12) }, (_, i) =>
        rangeRequest('consumer-' + i, ranges[rand(ranges.length)]!),
      );
      expect(groupRangesByCompatibility(requests, available)).toEqual(
        reference(requests, available),
      );
    }
  });

  it('does not create a group for a range with no available version', () => {
    const requests = [rangeRequest('consumer', '^2.0.0')];

    expect(groupRangesByCompatibility(requests, ['1.0.0'])).toEqual([]);
  });

  it('does not create a group for an invalid range', () => {
    const requests = [rangeRequest('consumer', 'invalid-range')];

    expect(groupRangesByCompatibility(requests, ['1.0.0'])).toEqual([]);
  });

  it('does not create groups when there are no available versions', () => {
    const requests = [rangeRequest('consumer', '^1.0.0')];

    expect(groupRangesByCompatibility(requests, [])).toEqual([]);
  });

  it('excludes prereleases unless the range explicitly includes prereleases', () => {
    const requests = [
      rangeRequest('stable-range', '^2.0.0'),
      rangeRequest('prerelease-range', '^2.0.0-0'),
    ];

    expect(groupRangesByCompatibility(requests, ['2.0.0-beta.1'])).toEqual([[requests[1]]]);
  });
});
