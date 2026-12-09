# Changelog

## [1.8.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.8.0...v1.8.1) (2026-12-09)


### Bug Fixes

* **core:** align init suggestions across output modes ([154b251](https://github.com/ben-lau/deps-conflict-resolver/commit/154b25170562681aaa18aa0c3f4e3eb8eb7cc9a0))
* **core:** clarify CLI init guidance and deduplicate actions ([48873c1](https://github.com/ben-lau/deps-conflict-resolver/commit/48873c1c273e87d69e7b21e4ab66e1542fae1e5c))
* **core:** clarify init entry selection and report config writes ([451be04](https://github.com/ben-lau/deps-conflict-resolver/commit/451be04cb4575c057c5f139e5b59522525d47110))
* **core:** close alias resolution edge cases ([57862b4](https://github.com/ben-lau/deps-conflict-resolver/commit/57862b48cd4521b3337c002430db120bfc03aeba))
* **core:** deduplicate preparation warnings ([b60f5b6](https://github.com/ben-lau/deps-conflict-resolver/commit/b60f5b61db45094477f8ec2d1c944d117da2b2af))
* **core:** generate valid fallback alias names ([cc31fd5](https://github.com/ben-lau/deps-conflict-resolver/commit/cc31fd58c1882b0ad1fc5fc441d5248636e9d540))
* **core:** honor physical exclusions in shared peer diagnostics ([a5e994e](https://github.com/ben-lau/deps-conflict-resolver/commit/a5e994e5e15bc2d7eb9181ee1a8ba34c5a03e9f5))
* **core:** keep generated aliases valid with an empty prefix ([dcdf7fa](https://github.com/ben-lau/deps-conflict-resolver/commit/dcdf7faf5ed56f064e110ff2b32c9dcf9e4b39cc))
* **core:** prefix generated aliases that start with a dash ([7b7fb3c](https://github.com/ben-lau/deps-conflict-resolver/commit/7b7fb3c42c8a44697d6f0eeb95cb7bac916c3cea))
* **core:** preserve verified alias reuse during planning ([f647b3c](https://github.com/ben-lau/deps-conflict-resolver/commit/f647b3c6c9af1d8008681bc1a479650ba7b13e13))
* **core:** track relevant workspace package lookups ([de3d394](https://github.com/ben-lau/deps-conflict-resolver/commit/de3d39460fcd454496eb023f6b362ea455df8746))
* **core:** validate init suggestions before writing config ([2701710](https://github.com/ben-lau/deps-conflict-resolver/commit/2701710b71914f3c302299f24c567f97eb699300))
* **core:** verify native paths for physical alias providers ([fb5a7f6](https://github.com/ben-lau/deps-conflict-resolver/commit/fb5a7f622ba1a2afe660f14e6a3a1cbba9363c06))
* **utils:** share bare package request parsing ([cfea4f6](https://github.com/ben-lau/deps-conflict-resolver/commit/cfea4f6ac602f386760bfb56c50304a686174ebf))
* **vite:** include all affected SSR request names ([f243fc1](https://github.com/ben-lau/deps-conflict-resolver/commit/f243fc13846de7437fecfee191a02fd4674f54dd))
* **vite:** keep SSR entry requests in the preparation snapshot ([adae9db](https://github.com/ben-lau/deps-conflict-resolver/commit/adae9db29aaf0d2f365346af48820e3d27c51201))
* **vite:** track host requests entering prepared scopes ([e619706](https://github.com/ben-lau/deps-conflict-resolver/commit/e619706696aef6a09184df574591a87cdf77dc47))
* **vite:** verify build alias providers ([a71680f](https://github.com/ben-lau/deps-conflict-resolver/commit/a71680fb19b9b6ce5d5091d5aeb031b5436f6064))
* **vite:** verify optimized alias providers ([ea22850](https://github.com/ben-lau/deps-conflict-resolver/commit/ea22850aa36fe43449c58d64ecc7b9d74aed6e8e))
* **webpack:** isolate state per compiler ([d79c8f9](https://github.com/ben-lau/deps-conflict-resolver/commit/d79c8f912a645a5ebe8873a8cb030fc4b7197a2d))
* **webpack:** preserve native handling of unresolved redirects ([da86080](https://github.com/ben-lau/deps-conflict-resolver/commit/da86080409f8d82e20bb252e732a6cec81ece01f))
* **webpack:** respect explicitly ignored entry modules ([d0f5fe8](https://github.com/ben-lau/deps-conflict-resolver/commit/d0f5fe8a88072427f564f864b8df95c4a66c3a92))
* **webpack:** verify automatic alias providers ([f178e49](https://github.com/ben-lau/deps-conflict-resolver/commit/f178e49d16bc517a4e61361ae249b4bf20d91ac2))


### Performance

* **core:** defer name-keyed analysis reports ([836b1e8](https://github.com/ben-lau/deps-conflict-resolver/commit/836b1e870634fca92c89bf67787fa8285fcde6e4))


### Code Refactoring

* **core:** centralize installed alias inventory ([26970dd](https://github.com/ben-lau/deps-conflict-resolver/commit/26970dd971f82e1a840adeaf2ef12df7aa465477))
* **core:** derive CLI suggestions from diagnostics ([ec89f9e](https://github.com/ben-lau/deps-conflict-resolver/commit/ec89f9e95fb185151096c82e6d050c171ac9530f))
* **core:** extract physical scope projection ([c582af3](https://github.com/ben-lau/deps-conflict-resolver/commit/c582af3eb1c2e1940eaad4f21869897cb15de5c7))
* **core:** isolate package manager commands ([cea0849](https://github.com/ben-lau/deps-conflict-resolver/commit/cea0849ba11d1483a4dce928161d9ad3bf56295e))
* **core:** match automatic redirects by physical path ([0b24c5d](https://github.com/ben-lau/deps-conflict-resolver/commit/0b24c5d91d7f707483f2b65bb0fc0de96342debb))
* **core:** narrow package manifest lookup ([bc3e0b0](https://github.com/ben-lau/deps-conflict-resolver/commit/bc3e0b0c5f8f830bb4dce5c8cb93fb0adc2fd959))
* **core:** publish complete preparation generations ([5952a37](https://github.com/ben-lau/deps-conflict-resolver/commit/5952a370f1b34accd6f4973229c91b4200ab90d9))
* **core:** remove unused internal code ([8295227](https://github.com/ben-lau/deps-conflict-resolver/commit/829522752908c0b1e9030f183111b7e56f6ab9a9))
* **core:** require physical paths in alias plans ([fdecae0](https://github.com/ben-lau/deps-conflict-resolver/commit/fdecae03c927baaa21ff6dd51bc21e79841fb2b9))
* **core:** separate alias version planning ([2e1f38a](https://github.com/ben-lau/deps-conflict-resolver/commit/2e1f38a71fba0622e7d351c27101217dad506cb2))
* **vite:** use native esbuild resolution ([9093293](https://github.com/ben-lau/deps-conflict-resolver/commit/9093293a2e3113e7e5de922746a4e0c5e8051b0c))

## [1.8.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.4...v1.8.0) (2026-12-03)


### Features

* **core:** recognize peers from verified private installations ([a542bff](https://github.com/ben-lau/deps-conflict-resolver/commit/a542bff93445b1ea078c3c55f7026e6a2a89e8be))


### Bug Fixes

* **vite:** verify optimized peer sources in strict development ([6b08f3d](https://github.com/ben-lau/deps-conflict-resolver/commit/6b08f3d03fba3d244d04467deccec1e9423d5f5b))

## [1.7.4](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.3...v1.7.4) (2026-12-03)


### Performance

* **vite:** reuse observed paths for provider watches ([517bf62](https://github.com/ben-lau/deps-conflict-resolver/commit/517bf62a905ffda9b1583379ab4398d63c1e7816))

## [1.7.3](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.2...v1.7.3) (2026-12-03)


### Bug Fixes

* **core:** isolate resolver and plugin logging ([106f4aa](https://github.com/ben-lau/deps-conflict-resolver/commit/106f4aa8aa897f9d9506afc4f06cfaf0297db01a))


### Performance

* reduce published size with shared chunks ([24f8fc8](https://github.com/ben-lau/deps-conflict-resolver/commit/24f8fc8d56a302d71165becd5bd501c05cb4b6dc))

## [1.7.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.1...v1.7.2) (2026-12-03)


### Bug Fixes

* **core:** deduplicate CLI advice and clarify strict setup ([a47be7b](https://github.com/ben-lau/deps-conflict-resolver/commit/a47be7b93aa812b1145fedb72080cc36940b6dd0))
* **core:** explain undeclared peers and summarize preparation warnings ([9e8c9b6](https://github.com/ben-lau/deps-conflict-resolver/commit/9e8c9b69ec5c5546d7ce11e414b4debf8619889a))
* **core:** report verified alias reuse after installation ([b1add58](https://github.com/ben-lau/deps-conflict-resolver/commit/b1add5850b403e47abe7c40490f28db7994667c2))
* include the changelog in the published package ([aee3045](https://github.com/ben-lau/deps-conflict-resolver/commit/aee3045406ede3486aace5846e6ceb9d3e88cbbb))


### Code Refactoring

* **core:** consolidate alias inventory and workspace lookup ([a436a5f](https://github.com/ben-lau/deps-conflict-resolver/commit/a436a5f5b3797ddeaefd7c64facdef80663d8f8c))
* **vite:** reuse module request parsing for SSR externals ([ed137aa](https://github.com/ben-lau/deps-conflict-resolver/commit/ed137aaaa2ec400e97b2fe2ada65fb9a70412929))

## [1.7.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.0...v1.7.1) (2026-12-03)


### Bug Fixes

* **core:** enforce Yarn metadata credential and HTTP policies ([c7e6609](https://github.com/ben-lau/deps-conflict-resolver/commit/c7e6609fb58e79ddbc489cf947e6d34ca09309a2))
* **core:** follow workspace ownership edges for peer providers ([7621ef9](https://github.com/ben-lau/deps-conflict-resolver/commit/7621ef98468fbcad89f96f4435f36bf5b21fccb9))
* **core:** honor modern Yarn scoped registries for metadata ([3ac9ed6](https://github.com/ben-lau/deps-conflict-resolver/commit/3ac9ed6ad9afdfb1e3e2d1dd2eacb118f7771c0e))
* **core:** plan one peer version per physical importer ([ecf0516](https://github.com/ben-lau/deps-conflict-resolver/commit/ecf05167cb2d916b54ec5506ee57739cc8a334dd))
* **core:** protect peer scopes for shared and hoisted entries ([fbfbef2](https://github.com/ben-lau/deps-conflict-resolver/commit/fbfbef297fff9f6859c9b92d66ac40e7610089ef))
* **core:** refresh Yarn settings and protect shared peer scopes ([cb215c9](https://github.com/ben-lau/deps-conflict-resolver/commit/cb215c911b31eb966258022045a18c71b6333fc1))

## [1.7.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.6.3...v1.7.0) (2026-12-02)

### Preview migration

Replace the preview-only `preparedPlan: true` build option with `offline: true`. Use `prepare --strict` to install or update aliases before an offline build. Existing compatible aliases can be reused directly.

### Features

* **core:** guide offline resolver setup and diagnosis ([d95adca](https://github.com/ben-lau/deps-conflict-resolver/commit/d95adcab20d66f7210988d96a80a48f20ecc4937))
* **core:** honor scoped npm registries for metadata ([1fec9d1](https://github.com/ben-lau/deps-conflict-resolver/commit/1fec9d19ba2d3ea59cf33c96f94400cb50cf1031))
* **core:** measure dependency preparation phases ([152240b](https://github.com/ben-lau/deps-conflict-resolver/commit/152240b0d95fd68542bb7a8708635eb7b07e960f))


### Bug Fixes

* **core:** check linked peers in generated directories ([0267d6f](https://github.com/ben-lau/deps-conflict-resolver/commit/0267d6f548e83bba26232ae836d1f09ca245c3b9))
* **core:** explain unchecked peer version candidates ([ecd3972](https://github.com/ben-lau/deps-conflict-resolver/commit/ecd3972195672cfb8a503047868243ae9a9e8888))
* **core:** guard against offline redirects changing mid-build ([184182e](https://github.com/ben-lau/deps-conflict-resolver/commit/184182ea959bac37d91864850e28a995981a3e6b))
* **core:** honor explicit registry for scoped aliases ([36e8a4a](https://github.com/ben-lau/deps-conflict-resolver/commit/36e8a4a06604fb9b9f960602d7ff64a1d9809a56))
* **core:** keep failed preparation reports scoped to the attempt ([8e62995](https://github.com/ben-lau/deps-conflict-resolver/commit/8e6299574e62e79c7fd05aee4b21c4d33c5e8d3e))
* **core:** make setup and optional peer diagnostics actionable ([28edc38](https://github.com/ben-lau/deps-conflict-resolver/commit/28edc388d711ca8b510d3a583de04ff8b1a264e3))
* **core:** preserve exact registry scopes during installation ([00d573d](https://github.com/ben-lau/deps-conflict-resolver/commit/00d573d2647514fce410076de9deb699c712f9cc))
* **core:** preserve workspace peer version constraints ([831343e](https://github.com/ben-lau/deps-conflict-resolver/commit/831343e4c8896db6684ca401d3916e993677475e))
* **core:** protect occupied alias installation slots ([be13085](https://github.com/ben-lau/deps-conflict-resolver/commit/be130854d0314f7379ae4a36d947a730be2c9a97))
* **core:** publish dependency preparation failures atomically ([307473a](https://github.com/ben-lau/deps-conflict-resolver/commit/307473a61091f899646ae70e55a8ea526de4c82f))
* **core:** revisit peer providers across entry scopes ([b19c71f](https://github.com/ben-lau/deps-conflict-resolver/commit/b19c71fc7f355bc3cb15fc4079722058eca0e131))
* **core:** verify exact scoped registries on Yarn Classic ([78066f1](https://github.com/ben-lau/deps-conflict-resolver/commit/78066f11d1b88290af7bbfaa32074a1206e611a4))
* **core:** verify pnpm workspace injection sources ([ec9edcf](https://github.com/ben-lau/deps-conflict-resolver/commit/ec9edcfb6ce36e8a2e24c43d41d434a384361f8a))
* **core:** verify required peers from their actual consumers ([f1fe4cc](https://github.com/ben-lau/deps-conflict-resolver/commit/f1fe4ccb4a859202e232c9f424e15b0cd525d36f))
* **vite:** fall back to directory polling when native watches fail ([d7b1c96](https://github.com/ben-lau/deps-conflict-resolver/commit/d7b1c96bb9b4f47262cc67870b6c272a0bc6f111))
* **vite:** guard native watch against stale alias paths ([ae1c88e](https://github.com/ben-lau/deps-conflict-resolver/commit/ae1c88ed9ae8109271711ff103eec1f3842e859a))
* **vite:** observe installed links through parent directories ([5d7375e](https://github.com/ben-lau/deps-conflict-resolver/commit/5d7375e44a4a44a6676cae62a62162f7af4be891))
* **vite:** recheck missing package lookups before first build ([0a91c8a](https://github.com/ben-lau/deps-conflict-resolver/commit/0a91c8a06c825b09e889f2999d45e2141722cbe7))
* **vite:** refresh production watch resolutions ([e06f287](https://github.com/ben-lau/deps-conflict-resolver/commit/e06f28773a34291065d5b123ea27cb7631e3dcff))
* **vite:** reject retired options when creating the plugin ([d12757f](https://github.com/ben-lau/deps-conflict-resolver/commit/d12757fb5e8c16fee9f9bf836dbc42b2b5d1b755))
* **vite:** track installed package paths across watch builds ([da377a9](https://github.com/ben-lau/deps-conflict-resolver/commit/da377a9d76244406293754ef084820ae29fb9307))
* **vite:** track watch rebuilds by environment ([3b18168](https://github.com/ben-lau/deps-conflict-resolver/commit/3b181689a9c3e1d5b339419283d283eeefd8e34e))
* **vite:** verify installed paths before publishing builds ([5db700b](https://github.com/ben-lau/deps-conflict-resolver/commit/5db700bdfa2c2791679d7c807267bbbfde33903f))
* **vite:** watch installed providers and nearer slots ([2ac7637](https://github.com/ben-lau/deps-conflict-resolver/commit/2ac7637d5b440f2cf4628c9733ff5fdefb8f112e))
* **webpack:** isolate strict guards for child compilations ([8208862](https://github.com/ben-lau/deps-conflict-resolver/commit/82088625c62cb4f52041d6ecc5dced3d1cd5e4f4))


### Performance

* **core:** reuse physical lookups in analysis projection ([6b6dbbb](https://github.com/ben-lau/deps-conflict-resolver/commit/6b6dbbb68da3c615add4f3b945c87e99505f8926))
* **vite:** filter guarded build and optimizer requests ([9513e7f](https://github.com/ben-lau/deps-conflict-resolver/commit/9513e7f178a0495f8af7d999bdd0ab8b50746456))
* **vite:** omit unused resolution hook for empty plans ([79fd368](https://github.com/ben-lau/deps-conflict-resolver/commit/79fd3681f0d29588ec31961d19e44413203d1789))
* **webpack:** avoid allocations for unrelated requests ([6789780](https://github.com/ben-lau/deps-conflict-resolver/commit/6789780078807ef909f9c097a3d59f89856a65c0))
* **webpack:** fast-path unrelated module requests ([f7efc8c](https://github.com/ben-lau/deps-conflict-resolver/commit/f7efc8ca8f0aa168c3c7f5d7d18cfa5d27466fe7))


### Code Refactoring

* **core:** own watch inputs in one module ([d3d8362](https://github.com/ben-lau/deps-conflict-resolver/commit/d3d8362727113c8cb3e69bb87eccc15109599db2))
* **core:** publish dependency generations atomically ([955cd6c](https://github.com/ben-lau/deps-conflict-resolver/commit/955cd6c784eb8873629e65a049e697f390513fdb))
* **core:** remove name-based graph traversal ([5352ee4](https://github.com/ben-lau/deps-conflict-resolver/commit/5352ee40335bf677d0354b87d1be211dae1bb2e9))
* **core:** share physical scope matching ([013c47a](https://github.com/ben-lau/deps-conflict-resolver/commit/013c47ac1aa46fc4b940d9cba9e900ad1bfdf32a))
* retire preview plans and Vue source hints ([595ae23](https://github.com/ben-lau/deps-conflict-resolver/commit/595ae237dc601a42bb42685f5d44d1db9a72e738))

## [1.6.3](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.6.2...v1.6.3) (2026-11-27)


### Bug Fixes

* **core:** preserve custom redirect origins ([0258b7f](https://github.com/ben-lau/deps-conflict-resolver/commit/0258b7fc4234563972782f65a2e075d76ab0244a))
* **core:** reconsider conflicting peer providers ([c1a52a6](https://github.com/ben-lau/deps-conflict-resolver/commit/c1a52a6a0a427072eae4265db9d65bfe86f7e011))

## [1.6.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.6.1...v1.6.2) (2026-11-27)


### Bug Fixes

* **core:** isolate published analysis results ([e6dd896](https://github.com/ben-lau/deps-conflict-resolver/commit/e6dd8961fc590c74fa23bc8219ef9df8c8b2aeb3))
* **core:** verify installed alias peer identity ([90adf06](https://github.com/ben-lau/deps-conflict-resolver/commit/90adf063a2b93ea10558f69db98d41071676b839))
* **webpack:** retry preparation on the next build ([542bf43](https://github.com/ben-lau/deps-conflict-resolver/commit/542bf4349aaa9776c1038a6c39e715a5f5ced21d))

## [1.6.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.6.0...v1.6.1) (2026-11-25)


### Bug Fixes

* **core:** publish verified dependency preparation snapshots ([243dc19](https://github.com/ben-lau/deps-conflict-resolver/commit/243dc1956da0b3cfe9c7200faaa82a9351decbf8))
* **core:** resolve manifests from current package lookup paths ([fc1bac1](https://github.com/ben-lau/deps-conflict-resolver/commit/fc1bac1b9331122daeaaf32839b280875a4ee8b2))
* **vite:** align resolution hooks across pre-bundlers ([fa39455](https://github.com/ben-lau/deps-conflict-resolver/commit/fa394555e4a4f102bcf4ad7540214c47fb20cc1f))
* **vite:** route resolver logs through the host logger ([b2829ac](https://github.com/ben-lau/deps-conflict-resolver/commit/b2829ac9e466e4f0ed910d68cd89dc8b668248e6))


### Performance

* **webpack:** reuse verified analysis during watch builds ([eb2bf3b](https://github.com/ben-lau/deps-conflict-resolver/commit/eb2bf3b90304b2b024e6fea065dcbb316c2fc721))

## [1.6.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.5.2...v1.6.0) (2026-11-24)


### Features

* **core:** share resolver options through CLI config modules ([b51ea47](https://github.com/ben-lau/deps-conflict-resolver/commit/b51ea47983c9bdfa617225b5a1896c449b5e9ea5))


### Bug Fixes

* **core:** honor workspace roots and registry settings ([be954b9](https://github.com/ben-lau/deps-conflict-resolver/commit/be954b977768e5b5874550908c4c807d7b6a2078))
* **core:** keep dependency preparation ordered ([656afe2](https://github.com/ben-lau/deps-conflict-resolver/commit/656afe290d5e682922522f196a83caf4b12a7bd3))
* **core:** select aliases against effective peer providers ([2e8e88d](https://github.com/ben-lau/deps-conflict-resolver/commit/2e8e88dce306480550473ebd8908c667bcc10f71))
* **core:** validate peers against installed package contexts ([e102d0f](https://github.com/ben-lau/deps-conflict-resolver/commit/e102d0f4361739c962fb69f2244be6954680e3ed))
* **vite:** preserve scoped resolution across build and optimization ([e14c131](https://github.com/ben-lau/deps-conflict-resolver/commit/e14c131c2a1810423bcb8041ec4e3913d4e82aad))
* **webpack:** tolerate compilers without cache hooks ([04d29d1](https://github.com/ben-lau/deps-conflict-resolver/commit/04d29d199369b40adb34db5c61630183c76766f5))


### Performance

* **core:** share resolution for verified sibling importers ([4cbc430](https://github.com/ben-lau/deps-conflict-resolver/commit/4cbc43053f69518e2d81637836fdba3e88c813fc))
* **vite:** filter unrelated resolver requests ([2eaf562](https://github.com/ben-lau/deps-conflict-resolver/commit/2eaf562221918118b15f34218dcec047ca5f8733))

## [1.5.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.5.1...v1.5.2) (2026-11-23)


### Bug Fixes

* **core:** allow owning workspace packages to satisfy host-undeclared peers ([07f94c6](https://github.com/ben-lau/deps-conflict-resolver/commit/07f94c6afd73800412c661ae051c8973c6129031))
* **core:** catch configured importer ambiguity during initialization ([207edba](https://github.com/ben-lau/deps-conflict-resolver/commit/207edba6a3cdab7cc64d18a226000592ed1d663e))
* **core:** harden shared-peer protocol resolution and nested pruning boundaries ([7a4a023](https://github.com/ben-lau/deps-conflict-resolver/commit/7a4a0231cd21ca1a7da01ada352172fd27105ba0))
* **core:** keep descendant redirects without a compatible provider ([45d702c](https://github.com/ben-lau/deps-conflict-resolver/commit/45d702c47b98c6ddd399f358ee823c3d7f22dcb3))
* **core:** normalize installed peer requests across alias names ([f2999c2](https://github.com/ben-lau/deps-conflict-resolver/commit/f2999c2839f66748160e7f148e42deb6dd1c2ab3))
* **core:** prune incompatible aliases from descendant ties ([1877e04](https://github.com/ben-lau/deps-conflict-resolver/commit/1877e046228e91c77538a93c67ea33c5e1abc3bf))
* **core:** validate peer contexts against active alias rules ([96a1cd0](https://github.com/ben-lau/deps-conflict-resolver/commit/96a1cd05febf744af3c29f2696bd2706e134b43f))
* **core:** verify workspace peer identity and avoid redundant snapshot realpaths ([8ed8f1c](https://github.com/ben-lau/deps-conflict-resolver/commit/8ed8f1c6b0b1905609531705417b9b5c2bf6c9d9))
* **vite:** preserve all reachable workspace routes in SSR builds ([3148043](https://github.com/ben-lau/deps-conflict-resolver/commit/3148043cea71c378a2ac76244e3870a6b70c8ed6))


### Performance

* **core:** retain canonical path cache across init and precompile peerOverrides ([1a1a501](https://github.com/ben-lau/deps-conflict-resolver/commit/1a1a5018cdb7feb5149b0afe0de0ebe4913b792b))

## [1.5.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.5.0...v1.5.1) (2026-11-20)


### Bug Fixes

* **core:** close peerOverrides pipeline across dependency graph and shared contexts ([addfde1](https://github.com/ben-lau/deps-conflict-resolver/commit/addfde181a48384143bc5f66910984d0beac1ce4))
* **core:** isolate pruned descendants across nested node_modules and sibling aliases ([f48bfd3](https://github.com/ben-lau/deps-conflict-resolver/commit/f48bfd3a89d0fbc367b02f0d8c6456f0646bfd4e))
* **core:** preserve all workspace entry paths for shared physical roots ([543f082](https://github.com/ben-lau/deps-conflict-resolver/commit/543f0822c9950cbe655de2e4857009910c6c301d))


### Performance

* **core:** cache canonical package paths and skip redundant shared-peer checks ([0a969b9](https://github.com/ben-lau/deps-conflict-resolver/commit/0a969b970f233012d0baa40eecc05fe76e870a73))

## [1.5.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.4.2...v1.5.0) (2026-11-20)


### Features

* **core:** support peerOverrides for inaccurate upstream peer ranges ([a094516](https://github.com/ben-lau/deps-conflict-resolver/commit/a094516e55ca9307ae4e69bdd2e7cc12ea3575ea))


### Bug Fixes

* **core:** discover configured dependency instances through workspace links ([4e020fb](https://github.com/ben-lau/deps-conflict-resolver/commit/4e020fb3512e5b5e3f10a23b8e98097a9a2429a2))
* **core:** skip descendants whose declared peers only match the host ([7da25ac](https://github.com/ben-lau/deps-conflict-resolver/commit/7da25ac41d7765f2ee37b08176388ea253cbeb1a))

## [1.4.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.4.1...v1.4.2) (2026-12-31)


### Performance

* **core:** reuse version candidates for repeated ranges ([b658955](https://github.com/ben-lau/deps-conflict-resolver/commit/b658955e40bc1794bd9b4b94b070166d870b2c30))

## [1.4.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.4.0...v1.4.1) (2026-12-27)


### Bug Fixes

* **webpack:** invalidate affected watch modules and resolve linked aliases ([23ed4d5](https://github.com/ben-lau/deps-conflict-resolver/commit/23ed4d52cb8e96e749edcb518f2698bac9622e0f))

## [1.4.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.3.0...v1.4.0) (2026-12-26)


### Features

* **vite:** support SSR optimization and native Rolldown ([20b7cce](https://github.com/ben-lau/deps-conflict-resolver/commit/20b7cce93b4ac4f0a665cb8928cafc468aed93b5))

## [1.3.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.2.0...v1.3.0) (2026-12-16)


### Features

* **core:** add doctor and prepare CLI commands ([153a78f](https://github.com/ben-lau/deps-conflict-resolver/commit/153a78ffc9f8d5d48565f4f25a65672807ff3b0c))

## [1.2.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.1.2...v1.2.0) (2026-12-14)


### Features

* **core:** add indexed resolution and deterministic preparation ([bc499c6](https://github.com/ben-lau/deps-conflict-resolver/commit/bc499c6a5f086874ac6e3ef68e45ab9e4e43267b))

## [1.1.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.1.1...v1.1.2) (2026-12-04)


### Bug Fixes

* **core:** resolve dependency conflicts using package paths and importer-specific dependency graphs ([67f1afe](https://github.com/ben-lau/deps-conflict-resolver/commit/67f1afe67bfa428ee2066da95b87624d52191ce4))
* **core:** preserve root-visible dependencies and scoped include rules ([c2cd33c](https://github.com/ben-lau/deps-conflict-resolver/commit/c2cd33c4293a6dcc4a600c55f7b2024f37065c23))

## [1.1.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.1.0...v1.1.1) (2026-12-01)


### Bug Fixes

* **ci:** 修复 release-please 仍自动提取 component 的问题 ([4c9171b](https://github.com/ben-lau/deps-conflict-resolver/commit/4c9171b46d067a50eb939f7d72d914eeb5603118))
* **ci:** 收紧 release-please publish 条件并清理无效 extra-files ([885f0fb](https://github.com/ben-lau/deps-conflict-resolver/commit/885f0fbd0779e6dc3789664873d5f76c4dd702a9))
* **core:** revalidate reused aliases after package-manager attempts ([f10780e](https://github.com/ben-lau/deps-conflict-resolver/commit/f10780eaaa9899c2c473a1be6b32031a6218a3fb))
* **core:** verify installed aliases before accepting success ([4dcd0e5](https://github.com/ben-lau/deps-conflict-resolver/commit/4dcd0e58584b5d8e47b49030217e8ba0360890cf))
* **deps:** save exact aliases and forward Yarn registries ([7585ef8](https://github.com/ben-lau/deps-conflict-resolver/commit/7585ef88480bcb15c3285bcb856955384e998a44))
* **utils:** verify current visible package directories after relinking ([dbc3e3a](https://github.com/ben-lau/deps-conflict-resolver/commit/dbc3e3acd769beefff34834585fc0c329917d785))
* harden alias installation process ([6dc68d5](https://github.com/ben-lau/deps-conflict-resolver/commit/6dc68d59d831e227a7e86e4645c1358e3b67cbd0))
* harden cross-module alias publication ([44abcc0](https://github.com/ben-lau/deps-conflict-resolver/commit/44abcc08f9e330e95c84fb6861ae54466175c978))
* harden package-manager process lifecycle ([d833266](https://github.com/ben-lau/deps-conflict-resolver/commit/d833266a80a6af65fb093e999f7d5f2d06e75800))
* invoke package managers without shims ([85d76bf](https://github.com/ben-lau/deps-conflict-resolver/commit/85d76bfbbbbc469c58a594e69a9b73cf15d31c56))
* make resolver initialization idempotent ([4bab3ce](https://github.com/ben-lau/deps-conflict-resolver/commit/4bab3ce4c43758f7a6210de7165c205c07957a22))
* parse package-manager shim variables ([1c7b6ea](https://github.com/ben-lau/deps-conflict-resolver/commit/1c7b6ea54b784207bce5f4663a33790bc6912dd1))
* partition semver ranges by common versions ([644b50a](https://github.com/ben-lau/deps-conflict-resolver/commit/644b50a757aba28c25f0e1dd1dd248cdcac5b55f))
* preflight ambiguous alias identities ([011a580](https://github.com/ben-lau/deps-conflict-resolver/commit/011a58027e06bedd82f62ff3f00bd5a077d269b2))
* preserve alias ownership and install outcomes ([f97d875](https://github.com/ben-lau/deps-conflict-resolver/commit/f97d8756810fee7ddedcbaa665521a1b4078ba28))
* preserve registry body timeout and package exports ([fa800da](https://github.com/ben-lau/deps-conflict-resolver/commit/fa800da5186289bb0326a13af7bd05368e38956c))
* preserve resolver install outcome compatibility ([b59abe6](https://github.com/ben-lau/deps-conflict-resolver/commit/b59abe679d1d689ecc1407faff39f5afa2ccf4ff))
* prune inactive alias importer scopes ([5c0fe22](https://github.com/ben-lau/deps-conflict-resolver/commit/5c0fe2210dfa33b7270d43694b142fbdedd95bbc))
* refresh webpack resolver safely ([99078a6](https://github.com/ben-lau/deps-conflict-resolver/commit/99078a6ba5e2f18eb9b63c53df9e3dbe5244450a))
* reject ambiguous alias reuse ([985d848](https://github.com/ben-lau/deps-conflict-resolver/commit/985d8486fe2e0f82bb0872e4457916b7e4cd2010))
* restrict package-manager shim entrypoints ([b1bd084](https://github.com/ben-lau/deps-conflict-resolver/commit/b1bd08468219e756eea5f6d065d087129e9d56e3))
* reuse installed aliases offline ([946f9cd](https://github.com/ben-lau/deps-conflict-resolver/commit/946f9cdb2adf8edd2f00e81fef4598529253b56c))
* roll back failed resolver generations ([2b52219](https://github.com/ben-lau/deps-conflict-resolver/commit/2b522194a05767303de0b88104f872340be8f891))
* separate shadowed alias scopes ([aec11a3](https://github.com/ben-lau/deps-conflict-resolver/commit/aec11a334cc60760696c5cf279773af92073180a))
* skip optional peers and preserve aliases ([bc476d3](https://github.com/ben-lau/deps-conflict-resolver/commit/bc476d3fbe011bb25785152a4b5c6b0954ca71ea))
* skip unsatisfiable semver singleton groups ([a94372a](https://github.com/ben-lau/deps-conflict-resolver/commit/a94372ab0f171347469fd5586c61dc8ba7d3dbfe))
* validate reused alias identities ([eec15fe](https://github.com/ben-lau/deps-conflict-resolver/commit/eec15fe8caf42e19db0a5183bc5ee74508864959))
* 修复 CI 构建失败，指定 pnpm 版本并升级 GitHub Actions ([228d6f4](https://github.com/ben-lau/deps-conflict-resolver/commit/228d6f45cbc8bf58f3e86d9de2eaba5d53ff3329))
* 回退 GitHub Actions 至 v4，保持 Node.js 20 兼容 ([6d151eb](https://github.com/ben-lau/deps-conflict-resolver/commit/6d151ebef3411a13bfc36e6298a110da2dbc413a))

## 1.1.0 (2026-04-21)

### Features

* 1.0.0 ([50be793](https://github.com/ben-lau/deps-conflict-resolver/commit/50be79309cb55e0688d2f6d608656e52c698aaa5))
* 增加includeRedirects，修复遍历排除逻辑 bug，优化内存管理，提升性能减少微任务 ([21fe9cc](https://github.com/ben-lau/deps-conflict-resolver/commit/21fe9cc8bcf926dbd1e210bf8b026158ba7ba7e3))
