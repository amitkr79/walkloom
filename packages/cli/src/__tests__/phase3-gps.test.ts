import { describe, expect, it } from 'vitest';
import type { WalkLoomConfig } from '@walkloom/core';
import type { IntentsManifest, SiteIndex } from '@walkloom/ai/assistant';
import {
  applyHealPatches,
  evalIntents,
  formatEvalReport,
  formatHealReport,
  healTourSelectors,
  ingestMarkdownToSnippets,
  mergeSnippetsIntoSiteIndex,
  parseSitemapXml,
} from '../index';

describe('walkloom heal', () => {
  it('detects broken selectors, proposes high-confidence patches, and applies them', () => {
    const tour: WalkLoomConfig = {
      id: 'billing-tour',
      steps: [
        { id: 'healthy', target: '#sidebar', title: 'Sidebar' },
        { id: 'export', target: '#export-csv', title: 'Export Report', content: 'Download CSV' },
        { id: 'gone', target: '#completely-removed-xyz', title: 'Obscure Widget' },
      ],
    };

    const report = healTourSelectors(tour, [
      { selector: '#sidebar', label: 'Sidebar navigation' },
      { selector: '[data-testid="export-csv"]', testId: 'export-csv', label: 'Export CSV report' },
    ]);

    expect(report.healthyCount).toBe(1);
    expect(report.healed).toHaveLength(1);
    expect(report.healed[0]).toMatchObject({
      stepId: 'export',
      from: '#export-csv',
      to: '[data-testid="export-csv"]',
    });
    expect(report.unresolved).toHaveLength(1);
    expect(report.ok).toBe(false);

    const patched = applyHealPatches(tour, report, { minConfidence: 0.6 });
    expect(patched.steps[1]?.target).toBe('[data-testid="export-csv"]');
    expect(formatHealReport(report)).toContain('PATCH [export]');
  });
});

describe('walkloom eval', () => {
  const siteIndex: SiteIndex = {
    version: 1,
    generatedAt: '2026-12-20T00:00:00.000Z',
    routes: {
      '/license': {
        route: '/license',
        title: 'License Renewal',
        headings: ['Required Documents'],
        snippets: [],
        anchors: [],
      },
    },
  };

  it('passes clean manifests with 100% citations and accurate refusals', async () => {
    const manifest: IntentsManifest = {
      version: 1,
      intents: [
        {
          id: 'renew-license',
          title: 'Renew License',
          phrases: ['renew driving license'],
          prerequisites: [
            {
              label: 'Address proof PDF',
              sourceRoute: '/license',
              sourceHeading: 'Required Documents',
            },
          ],
          steps: [{ target: '[data-tour="renew"]', title: 'Renew' }],
        },
      ],
    };

    const report = await evalIntents(manifest, {
      siteIndex,
      unanswerableQueries: ['how do I buy a rocket ship?'],
    });
    expect(report.ok).toBe(true);
    expect(report.citationCoverage).toBe(1);
    expect(report.piiLeaks).toBe(0);
    expect(report.rbacErrors).toBe(0);
    expect(report.refusalPassed).toBe(1);
    expect(formatEvalReport(report)).toContain('PASS');
  });

  it('flags missing citations, dangling RBAC fallbacks, and PII leaks', async () => {
    const manifest: IntentsManifest = {
      version: 1,
      intents: [
        {
          id: 'bad-intent',
          title: 'Contact support@example.com',
          phrases: ['bad intent'],
          fallbackIntentId: 'does-not-exist',
          prerequisites: [{ label: 'Missing cite', sourceRoute: '', sourceHeading: '' }],
          steps: [{ target: 'div > ul > li:nth-child(2) > span:nth-child(1)', title: 'Deep' }],
        },
      ],
    };

    const report = await evalIntents(manifest);
    expect(report.ok).toBe(false);
    expect(report.piiLeaks).toBeGreaterThanOrEqual(1);
    expect(report.rbacErrors).toBe(1);
    expect(report.citationCoverage).toBe(0);
    expect(report.issues.some((i) => i.category === 'selector' && i.severity === 'warning')).toBe(
      true,
    );
  });
});

describe('walkloom ingest', () => {
  it('parses XML sitemaps and filters prefixes cleanly', () => {
    const xml = `
      <urlset>
        <url><loc>https://gov.example/services/license</loc></url>
        <url><loc>https://gov.example/services/passport</loc></url>
        <url><loc>https://gov.example/admin/secret</loc></url>
      </urlset>
    `;
    expect(parseSitemapXml(xml, { include: ['/services/'] })).toEqual([
      '/services/license',
      '/services/passport',
    ]);
  });

  it('ingests Markdown SOPs into classified snippets and merges without duplicates', () => {
    const md = `
# Required Documents
- Address proof PDF under 2 MB
- Existing license number

## Renewal Fee
Application fee is Rs. 400 online.
`;
    const snippets = ingestMarkdownToSnippets(md, { route: '/services/license' });
    expect(snippets).toHaveLength(2);
    expect(snippets[0]?.kind).toBe('requirement');
    expect(snippets[1]?.kind).toBe('fee');

    const idx1 = mergeSnippetsIntoSiteIndex(null, snippets);
    const idx2 = mergeSnippetsIntoSiteIndex(idx1, snippets);
    expect(idx2.routes['/services/license']?.snippets).toHaveLength(2);
  });
});
