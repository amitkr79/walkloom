/**
 * Self-contained browser build: core + UI + Floating UI as one script that
 * exposes `window.WalkLoom`. For `<script>` tag users, and for tools that
 * inject WalkLoom into a page they do not control (`walkloom preview`, the
 * DevTools extension, the visual builder). Built as IIFE; never imported.
 */
export * from '@walkloom/core';
export * from './index';
