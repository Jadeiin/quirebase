---
status: accepted
---

# Independent static delivery and container layers

Bundling UI and workspace code into a copied Python environment makes small releases replace
large dependency layers on deployment hosts. Containers now ship a static frontend gateway and
an API/worker image, with OS tools, third-party Python dependencies and workspace wheels in
separate layers. Both images use the same release tag and expose one browser origin through
the gateway, preserving Login Session authentication and the modular monolith.

The dependency stage consumes a hash-pinned export excluding workspace packages, rather than
their manifests directly, so workspace version changes with unchanged third-party requirements
can reuse the dependency layer. Application code is installed separately and copied only in
the final backend layer. UI files are not backend build inputs.

This revises the shared container delivery choice in [ADR 0002](0002-business-capability-modular-monolith.md)
and [ADR 0012](0012-svelte-application-and-http-boundary.md). Regular Python wheels still bundle
the UI for simple installations; backend container builds explicitly omit it and disable static
delivery. Frontend and backend release together without a promise of arbitrary version mixing.
Business ownership and API authorization remain in Python; the gateway serves static files and
preserves API, MCP and documentation paths and response policies.

The [HTTP delivery contract](../architecture/application-http-boundary.md#deployment-and-frontend-constraints)
defines runtime behavior, and [deployment instructions](../DEPLOYMENT.md#container-images-and-layer-reuse)
cover building, updating and verifying layer reuse. PWA and offline data behavior are outside
this decision.
