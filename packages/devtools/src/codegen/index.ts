import type { WalkLoomConfig } from '@walkloom/core';
import { serialize, stringLiteral } from './serialize';

export { serialize, stringLiteral, propertyKey } from './serialize';
export type { SerializeOptions, SerializeResult } from './serialize';
export { lintTourConfig, MAX_RECOMMENDED_STEPS } from './lint';
export type { AuthorWarning } from './lint';

/**
 * One generator, shared by `walkloom export`, `walkloom init`, the DevTools
 * extension and the visual builder, so every surface emits identical code.
 */
export type CodegenTarget = 'json' | 'vanilla' | 'react' | 'vue' | 'svelte' | 'angular';

export const CODEGEN_TARGETS: readonly CodegenTarget[] = [
  'json',
  'vanilla',
  'react',
  'vue',
  'svelte',
  'angular',
];

export interface CodegenOptions {
  /** Emit TypeScript (default true). Ignored for `json`. */
  typescript?: boolean;
  /** Spaces per indent level (default 2). */
  indent?: number;
}

export interface CodegenResult {
  code: string;
  /** Suggested file name, e.g. `OnboardingTour.tsx`. */
  filename: string;
  /** Things the output could not carry (functions, DOM refs), with their paths. */
  warnings: string[];
}

/** `"new-user onboarding"` → `NewUserOnboarding`; always a valid identifier. */
export function pascalCase(input: string): string {
  const words = input.match(/[A-Za-z0-9]+/g) ?? [];
  const name = words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
  if (!name) return 'Tour';
  return /^[0-9]/.test(name) ? `Tour${name}` : name;
}

function componentName(id: string): string {
  const base = pascalCase(id);
  return base.endsWith('Tour') ? base : `${base}Tour`;
}

/** Fixed key order so diffs of regenerated code stay small. */
const KEY_ORDER = ['id', 'version', 'steps'];

function ordered(config: WalkLoomConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of KEY_ORDER) if (key in config) out[key] = (config as never)[key];
  for (const [key, value] of Object.entries(config)) if (!(key in out)) out[key] = value;
  return out;
}

export function generateTourCode(
  config: WalkLoomConfig,
  target: CodegenTarget,
  options: CodegenOptions = {},
): CodegenResult {
  const ts = options.typescript !== false;
  const indent = options.indent ?? 2;
  const id = config.id ?? 'tour';
  const name = componentName(id);
  const warnings: string[] = [];
  const lit = (value: unknown, depth = 0, path?: string) => {
    const r = serialize(value, { indent, path });
    warnings.push(...r.skipped);
    // Re-indent nested output so it sits correctly inside generated code.
    return depth ? r.code.replace(/\n/g, `\n${' '.repeat(indent * depth)}`) : r.code;
  };

  if (target === 'json') {
    // serialize() only to report what JSON would silently drop (functions, nodes).
    warnings.push(...serialize(ordered(config)).skipped);
    const code = toJSON(ordered(config), indent, warnings);
    return { code: `${code}\n`, filename: `${id}.tour.json`, warnings: dedupe(warnings) };
  }

  const ext = ts ? 'ts' : 'js';
  const { steps, ...rest } = ordered(config) as Record<string, unknown> & { steps: unknown };
  const typeImport = ts ? `import type { WalkLoomConfig } from '@walkloom/core';\n` : '';
  const configType = ts ? ': WalkLoomConfig' : '';

  switch (target) {
    case 'vanilla': {
      const code =
        `import { WalkLoomEngine } from '@walkloom/core';\n` +
        `import { WalkLoomUI } from '@walkloom/ui';\n${typeImport}\n` +
        `export const config${configType} = ${lit(ordered(config))};\n\n` +
        `export const tour = new WalkLoomEngine(config);\n` +
        `const ui = new WalkLoomUI(tour);\n\n` +
        `/** Starts the tour; the UI is set up on first use. */\n` +
        `export async function start${name}()${ts ? ': Promise<void>' : ''} {\n` +
        `  await ui.init();\n` +
        `  await tour.start();\n` +
        `}\n`;
      return { code, filename: `${id}.tour.${ext}`, warnings: dedupe(warnings) };
    }

    case 'react': {
      const optionsCode = Object.keys(rest).filter((k) => k !== 'id').length
        ? lit(Object.fromEntries(Object.entries(rest).filter(([k]) => k !== 'id')))
        : '{}';
      const code =
        `import { Tour, useTour } from '@walkloom/react';\n` +
        (ts ? `import type { StepConfig, WalkLoomConfig } from '@walkloom/core';\n` : '') +
        `\nconst steps${ts ? ': StepConfig[]' : ''} = ${lit(steps, 0, 'steps')};\n\n` +
        `const options${ts ? `: Omit<WalkLoomConfig, 'id' | 'steps'>` : ''} = ${optionsCode};\n\n` +
        `/** Render inside <WalkLoomProvider>. Start it with \`use${name}().start()\`. */\n` +
        `export function ${name}() {\n` +
        `  return <Tour id={${stringLiteral(id)}} steps={steps} {...options} />;\n` +
        `}\n\n` +
        `export const use${name} = () => useTour(${stringLiteral(id)});\n`;
      return { code, filename: `${name}.${ts ? 'tsx' : 'jsx'}`, warnings: dedupe(warnings) };
    }

    case 'vue': {
      const { id: _id, ...noId } = ordered(config);
      void _id;
      const code =
        `<script setup${ts ? ' lang="ts"' : ''}>\n` +
        `import { useCreateTour, useTour } from '@walkloom/vue';\n${typeImport}\n` +
        `const config${ts ? `: Omit<WalkLoomConfig, 'id'>` : ''} = ${lit(noId)};\n\n` +
        `useCreateTour(${stringLiteral(id)}, config);\n` +
        `const { start } = useTour(${stringLiteral(id)});\n` +
        `</script>\n\n` +
        `<template>\n  <button type="button" @click="start()">Start tour</button>\n</template>\n`;
      return { code, filename: `${name}.vue`, warnings: dedupe(warnings) };
    }

    case 'svelte': {
      const code =
        `<script${ts ? ' lang="ts"' : ''}>\n` +
        `  import { initTour } from '@walkloom/svelte';\n` +
        (ts ? `  import type { WalkLoomConfig } from '@walkloom/core';\n` : '') +
        `\n  const config${configType} = ${lit(ordered(config), 1)};\n\n` +
        `  const tour = initTour(config);\n` +
        `</script>\n\n` +
        `<button type="button" on:click={() => tour.start()}>Start tour</button>\n`;
      return { code, filename: `${name}.svelte`, warnings: dedupe(warnings) };
    }

    case 'angular': {
      const selector = id.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
      const decoratorClass = ts
        ? `import { Component, OnInit } from '@angular/core';\n` +
          `import { WalkLoomService } from '@walkloom/angular';\n` +
          `${typeImport}\n` +
          `@Component({\n` +
          `  selector: 'app-${selector}',\n` +
          `  template: \`<button type="button" (click)="start()">Start tour</button>\`,\n` +
          `})\n` +
          `export class ${name}Component implements OnInit {\n` +
          `  readonly config: WalkLoomConfig = ${lit(ordered(config), 1)};\n\n` +
          `  constructor(private walkloom: WalkLoomService) {}\n\n` +
          `  ngOnInit(): void {\n` +
          `    this.walkloom.create(this.config);\n` +
          `  }\n\n` +
          `  async start(): Promise<void> {\n` +
          `    await this.walkloom.start(${stringLiteral(id)});\n` +
          `  }\n` +
          `}\n`
        : `import { Component } from '@angular/core';\n` +
          `import { WalkLoomService } from '@walkloom/angular';\n\n` +
          `@Component({\n` +
          `  selector: 'app-${selector}',\n` +
          `  template: \`<button type="button" (click)="start()">Start tour</button>\`,\n` +
          `})\n` +
          `export class ${name}Component {\n` +
          `  config = ${lit(ordered(config), 1)};\n\n` +
          `  constructor(walkloom) { this.walkloom = walkloom; }\n\n` +
          `  ngOnInit() {\n` +
          `    this.walkloom.create(this.config);\n` +
          `  }\n\n` +
          `  async start() {\n` +
          `    await this.walkloom.start(${stringLiteral(id)});\n` +
          `  }\n` +
          `}\n`;
      return {
        code: decoratorClass,
        filename: `${name}.component.${ext}`,
        warnings: dedupe(warnings),
      };
    }
  }
}

/** JSON.stringify that records (instead of silently dropping) non-JSON values. */
function toJSON(value: unknown, indent: number, warnings: string[]): string {
  return JSON.stringify(
    value,
    (key, v: unknown) => {
      if (typeof v === 'number' && !Number.isFinite(v)) {
        warnings.push(`${key}: ${v} is not valid JSON (written as null)`);
        return null;
      }
      return v;
    },
    indent,
  );
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}
