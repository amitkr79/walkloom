# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/amitkr79/walkloom/security/advisories/new),
not in a public issue. Include the affected package and version, steps to
reproduce, and the impact you expect.

We aim to acknowledge reports within 3 working days and to ship a fix or a
mitigation for confirmed issues within 30 days. Critical issues get priority.
We credit reporters in the advisory unless you ask us not to.

## Supported versions

Security fixes go into the latest minor release of each `@walkloom/*`
package.

## Scope

In scope: every package in this repository, its build output on npm and CDNs,
the `walkloom` CLI, and the DevTools extension it bundles.

Out of scope: vulnerabilities in your own application, in a CMS or flag
provider you connect, and issues that need a malicious sanitizer, provider or
config supplied by the integrator.

See [Security and compliance](apps/docs/content/security.md) for what
WalkLoom stores, how to meet CSP and SRI requirements, and how to handle
GDPR requests.
