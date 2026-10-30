# @exowatt/omegastar-sdk

The contract between an Omega Star plugin and the app that hosts it: config-API hooks (`useApi`,
`useCollection`, `useRecord`, `useEndpoint`, `useMutation`), read-only core data (`useTable`, `useRow`,
`useCoreQuery`, `coreRequest`), navigation, plugin settings/storage, theme and toasts.

Plugins never see a token: every call goes through the host (`globalThis.__OMEGASTAR_HOST__`, `HostV1`).
Tests use `@exowatt/omegastar-sdk/testing` (`createFakeHost`, `renderWithHost`).

Status: skeleton (1.0.0 surface, implementation in progress). Spec: CONTRACT §7.1.
