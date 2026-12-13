# Changelog

## [1.8.4](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.8.3...v1.8.4) (2026-12-13)


### Performance

* **utils:** reuse verified directories during package resolution ([0cce0a8](https://github.com/ben-lau/deps-conflict-resolver/commit/0cce0a80f1692b97e6e9c6dcb585bd3bd8c71952))

## [1.8.3](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.8.2...v1.8.3) (2026-12-13)


### Bug Fixes

* **core:** validate project directories before preparation ([e38ed51](https://github.com/ben-lau/deps-conflict-resolver/commit/e38ed51080bb8ae6bcc89b291628698f813c8afd))

## [1.8.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.8.1...v1.8.2) (2026-12-10)


### Bug Fixes

* **core:** align workspace exclusions with package managers ([719dbc6](https://github.com/ben-lau/deps-conflict-resolver/commit/719dbc62f16f313ab906e5d7a7d5e2bb6190ec97))
* **core:** preserve npm alias peer target identity ([015df04](https://github.com/ben-lau/deps-conflict-resolver/commit/015df0434c98ada53ccc80eb3209ab04373e1a5b))
* **core:** validate explicit CLI project directories ([6778390](https://github.com/ben-lau/deps-conflict-resolver/commit/6778390a5cce129d2f17c61ac462c3f89d5b8efb))
* **core:** verify workspace peer membership ([0dd0146](https://github.com/ben-lau/deps-conflict-resolver/commit/0dd0146f279c0f1f9ee933446beaba990a1e0a50))
* include linked guides in the package ([8505325](https://github.com/ben-lau/deps-conflict-resolver/commit/8505325238883a725520a184c9db4ee107e3446e))
* **vite:** clarify optimizer timings and summarize preparation warnings ([31e10e4](https://github.com/ben-lau/deps-conflict-resolver/commit/31e10e4a324451fb1ec77fa9df43596f52d02728))


### Performance

* **core:** reuse observed package lookups during preparation ([67c8b0c](https://github.com/ben-lau/deps-conflict-resolver/commit/67c8b0cebab9377d3b059fe36e9b03dd8b998fac))
* **utils:** scope cached Node lookup lists to preparation ([3e87b46](https://github.com/ben-lau/deps-conflict-resolver/commit/3e87b46c1836c06ebec9634a900f063ca859813d))


### Code Refactoring

* **core:** make alias selections and adapter preparation explicit ([2a14125](https://github.com/ben-lau/deps-conflict-resolver/commit/2a14125dc3dad5cfa22b16ce94ac70f82e1aa107))

## [1.8.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.8.0...v1.8.1) (2027-05-07)


### Bug Fixes

* **core:** align init suggestions across output modes ([8f99c96](https://github.com/ben-lau/deps-conflict-resolver/commit/8f99c96548661deeb6c8cc7b5c77f354b4c505fc))
* **core:** clarify CLI init guidance and deduplicate actions ([4f77231](https://github.com/ben-lau/deps-conflict-resolver/commit/4f77231452de546e5368ed0100ff94c78528095b))
* **core:** clarify init entry selection and report config writes ([a35219b](https://github.com/ben-lau/deps-conflict-resolver/commit/a35219b01e30a7fbd573ffc45451e34d9706a4bc))
* **core:** close alias resolution edge cases ([73ba666](https://github.com/ben-lau/deps-conflict-resolver/commit/73ba666c743027f8f68e2aa44ec9134f6ecda17e))
* **core:** deduplicate preparation warnings ([34312bc](https://github.com/ben-lau/deps-conflict-resolver/commit/34312bc7f5664049ba289228951d44871c4ba694))
* **core:** generate valid fallback alias names ([f846233](https://github.com/ben-lau/deps-conflict-resolver/commit/f84623399b1df55145071240868e345547c9c103))
* **core:** honor physical exclusions in shared peer diagnostics ([696a27e](https://github.com/ben-lau/deps-conflict-resolver/commit/696a27edb931b2a4ed3d0f0dd202d66c6b016dff))
* **core:** keep generated aliases valid with an empty prefix ([2450e73](https://github.com/ben-lau/deps-conflict-resolver/commit/2450e73bfd23c86da4bcae3c6ad0ad8229902524))
* **core:** prefix generated aliases that start with a dash ([550c771](https://github.com/ben-lau/deps-conflict-resolver/commit/550c771f5ba637b1c9cb2c3ef7770559e5af60a3))
* **core:** preserve verified alias reuse during planning ([0925e2c](https://github.com/ben-lau/deps-conflict-resolver/commit/0925e2c9fb380f4b0e683a1698b6e9b271fd796d))
* **core:** track relevant workspace package lookups ([aa8f5aa](https://github.com/ben-lau/deps-conflict-resolver/commit/aa8f5aae3a3710324fa5eb158ce8d162fce66a33))
* **core:** validate init suggestions before writing config ([8a865ff](https://github.com/ben-lau/deps-conflict-resolver/commit/8a865ff4facf0e1f795c6b278922c14dedbb5cc5))
* **core:** verify native paths for physical alias providers ([babda56](https://github.com/ben-lau/deps-conflict-resolver/commit/babda56253de533ab0bb85fd5590e9877cced4ab))
* **utils:** share bare package request parsing ([1be2863](https://github.com/ben-lau/deps-conflict-resolver/commit/1be2863baf92ca2265bbfafdf3dcb10534edec4d))
* **vite:** include all affected SSR request names ([d0b9236](https://github.com/ben-lau/deps-conflict-resolver/commit/d0b9236be771babe8c06b13043b9f8b10bd54cbc))
* **vite:** keep SSR entry requests in the preparation snapshot ([b0c4897](https://github.com/ben-lau/deps-conflict-resolver/commit/b0c48974a851f712445933b39b86a64b7ac3be8c))
* **vite:** track host requests entering prepared scopes ([347f2ec](https://github.com/ben-lau/deps-conflict-resolver/commit/347f2ec75f1401f5afcd281d0d775b8e07bc60c2))
* **vite:** verify build alias providers ([ec4e3e0](https://github.com/ben-lau/deps-conflict-resolver/commit/ec4e3e0c3412260edad1df3fc56f2a3d2ce5c8d8))
* **vite:** verify optimized alias providers ([76526fb](https://github.com/ben-lau/deps-conflict-resolver/commit/76526fbec81a2e162aa56e70c3bb3e0df9f04e30))
* **webpack:** isolate state per compiler ([ec2317b](https://github.com/ben-lau/deps-conflict-resolver/commit/ec2317bab4a5f166c427a8918a984dbb5579bb8b))
* **webpack:** preserve native handling of unresolved redirects ([8f855ea](https://github.com/ben-lau/deps-conflict-resolver/commit/8f855eae718cfe776471cbef7e6f2521c90af163))
* **webpack:** respect explicitly ignored entry modules ([a2e1783](https://github.com/ben-lau/deps-conflict-resolver/commit/a2e1783a3507c02e494b5a278c6d9e7ab6292e85))
* **webpack:** verify automatic alias providers ([c973ed3](https://github.com/ben-lau/deps-conflict-resolver/commit/c973ed334d0b3de2d40fb70bbeebd798d22dcad2))


### Performance

* **core:** defer name-keyed analysis reports ([656803c](https://github.com/ben-lau/deps-conflict-resolver/commit/656803c7df54b6f431e419d37617f711efd07654))


### Code Refactoring

* **core:** centralize installed alias inventory ([5ffe487](https://github.com/ben-lau/deps-conflict-resolver/commit/5ffe487ade52794773e3e51264ec94bad30a645d))
* **core:** derive CLI suggestions from diagnostics ([ba887a4](https://github.com/ben-lau/deps-conflict-resolver/commit/ba887a42bb37f7f1568e2aa5815bcb93c6a61556))
* **core:** extract physical scope projection ([85647b3](https://github.com/ben-lau/deps-conflict-resolver/commit/85647b34a7067696745b29763f6019ec298462c8))
* **core:** isolate package manager commands ([825624f](https://github.com/ben-lau/deps-conflict-resolver/commit/825624fb8b003f03e82d833fa95431a2306ce9a9))
* **core:** match automatic redirects by physical path ([a699456](https://github.com/ben-lau/deps-conflict-resolver/commit/a6994562b0fba88170b309c60cc8fa587b11901e))
* **core:** narrow package manifest lookup ([9c0f3a3](https://github.com/ben-lau/deps-conflict-resolver/commit/9c0f3a348f75df0a17f659e2bb99bb2471ea8d15))
* **core:** publish complete preparation generations ([cebb185](https://github.com/ben-lau/deps-conflict-resolver/commit/cebb1852b48c7bca94172b80f3f579f29b5bed29))
* **core:** remove unused internal code ([7a3a079](https://github.com/ben-lau/deps-conflict-resolver/commit/7a3a0794d846c146b1c831b0eb3815e9ec5ba21e))
* **core:** require physical paths in alias plans ([af676a0](https://github.com/ben-lau/deps-conflict-resolver/commit/af676a0aef08ee068f6e0764e62dbbf324593539))
* **core:** separate alias version planning ([b0a8c59](https://github.com/ben-lau/deps-conflict-resolver/commit/b0a8c59dd28156d6a50aa34ddf51b5435dd192c3))
* **vite:** use native esbuild resolution ([a0d6650](https://github.com/ben-lau/deps-conflict-resolver/commit/a0d6650d265e3ac356dd5a37fbac478949f911f9))

## [1.8.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.4...v1.8.0) (2027-03-31)


### Features

* **core:** recognize peers from verified private installations ([86e085d](https://github.com/ben-lau/deps-conflict-resolver/commit/86e085df080ad03184703f6b0212f8b6bb3e6aa6))


### Bug Fixes

* **vite:** verify optimized peer sources in strict development ([eb22854](https://github.com/ben-lau/deps-conflict-resolver/commit/eb2285489d67111319a31c761fa62c41e6339613))

## [1.7.4](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.3...v1.7.4) (2027-03-29)


### Performance

* **vite:** reuse observed paths for provider watches ([7720703](https://github.com/ben-lau/deps-conflict-resolver/commit/7720703842a925d3b09c30f4d15f7d2ade7fa080))

## [1.7.3](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.2...v1.7.3) (2027-03-27)


### Bug Fixes

* **core:** isolate resolver and plugin logging ([e6575cb](https://github.com/ben-lau/deps-conflict-resolver/commit/e6575cb2669c3ea16f6752d08ca892bea8e9aff7))


### Performance

* reduce published size with shared chunks ([14901ef](https://github.com/ben-lau/deps-conflict-resolver/commit/14901efa687506018b702c798876298ad7c962cf))

## [1.7.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.1...v1.7.2) (2027-03-25)


### Bug Fixes

* **core:** deduplicate CLI advice and clarify strict setup ([db27268](https://github.com/ben-lau/deps-conflict-resolver/commit/db27268d0a05d949fa70e759d08de0ebc70fb539))
* **core:** explain undeclared peers and summarize preparation warnings ([364a1c7](https://github.com/ben-lau/deps-conflict-resolver/commit/364a1c7dcc24ee81fc9b49fe845cb1fe099bc4a8))
* **core:** report verified alias reuse after installation ([092c6fa](https://github.com/ben-lau/deps-conflict-resolver/commit/092c6fa91e8b051a92379a23a6061bdbaef765d5))
* include the changelog in the published package ([6c6270a](https://github.com/ben-lau/deps-conflict-resolver/commit/6c6270a4a707a0057a732505d3011e30e4e83205))


### Code Refactoring

* **core:** consolidate alias inventory and workspace lookup ([b787261](https://github.com/ben-lau/deps-conflict-resolver/commit/b7872614f3e9eca897408d0635bd08ccfae9ef2c))
* **vite:** reuse module request parsing for SSR externals ([c76d2c2](https://github.com/ben-lau/deps-conflict-resolver/commit/c76d2c2249be8fcc958054996a4ef6d6b868f342))

## [1.7.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.7.0...v1.7.1) (2027-03-19)


### Bug Fixes

* **core:** enforce Yarn metadata credential and HTTP policies ([8772ff5](https://github.com/ben-lau/deps-conflict-resolver/commit/8772ff57d298139164ae5946fdc9a076d7d01a3c))
* **core:** follow workspace ownership edges for peer providers ([990aad1](https://github.com/ben-lau/deps-conflict-resolver/commit/990aad18ec5186824b0c98e67cda9e8b23b99cb6))
* **core:** honor modern Yarn scoped registries for metadata ([ce60eb0](https://github.com/ben-lau/deps-conflict-resolver/commit/ce60eb0bed5b25252537e9fc505ea65c48f9538d))
* **core:** plan one peer version per physical importer ([9bb5269](https://github.com/ben-lau/deps-conflict-resolver/commit/9bb52697df2fb04da1cc21a7eb69b4ec7fc2ffe7))
* **core:** protect peer scopes for shared and hoisted entries ([4c2ac7f](https://github.com/ben-lau/deps-conflict-resolver/commit/4c2ac7f05e6711c4a79b61063f58003a54857e08))
* **core:** refresh Yarn settings and protect shared peer scopes ([899677b](https://github.com/ben-lau/deps-conflict-resolver/commit/899677b49b535e16fe278ed96e35ed26e2fe0dda))

## [1.7.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.6.3...v1.7.0) (2027-03-11)

### Preview migration

Replace the preview-only `preparedPlan: true` build option with `offline: true`. Use `prepare --strict` to install or update aliases before an offline build. Existing compatible aliases can be reused directly.

### Features

* **core:** guide offline resolver setup and diagnosis ([fcf46e0](https://github.com/ben-lau/deps-conflict-resolver/commit/fcf46e0f7cae2965892d684b176c01639cb2ed01))
* **core:** honor scoped npm registries for metadata ([3979008](https://github.com/ben-lau/deps-conflict-resolver/commit/39790085c243b089e7ea2b68cd8a27d939d26396))
* **core:** measure dependency preparation phases ([0178d43](https://github.com/ben-lau/deps-conflict-resolver/commit/0178d43d226e272d655697505bcc4766a263af85))


### Bug Fixes

* **core:** check linked peers in generated directories ([9966921](https://github.com/ben-lau/deps-conflict-resolver/commit/9966921b568a818e143786f8504f324454cd4e7e))
* **core:** explain unchecked peer version candidates ([8701694](https://github.com/ben-lau/deps-conflict-resolver/commit/87016947cae4492c36e1cba1f5b7f4b12a7558c2))
* **core:** guard against offline redirects changing mid-build ([b842c7b](https://github.com/ben-lau/deps-conflict-resolver/commit/b842c7bbbe2a1ee7bffded2aae9b5613aae4da4e))
* **core:** honor explicit registry for scoped aliases ([5afad95](https://github.com/ben-lau/deps-conflict-resolver/commit/5afad95a898cd2447a2c19c4f73b80d9477c98b4))
* **core:** keep failed preparation reports scoped to the attempt ([c1211fe](https://github.com/ben-lau/deps-conflict-resolver/commit/c1211fe4be9eb3017fd5a74f93801b6befaddb83))
* **core:** make setup and optional peer diagnostics actionable ([5765b7c](https://github.com/ben-lau/deps-conflict-resolver/commit/5765b7c4d40f665c2f965e2ceff9ea9c8c9bf01e))
* **core:** preserve exact registry scopes during installation ([e6b5cce](https://github.com/ben-lau/deps-conflict-resolver/commit/e6b5cce16ae1e43c929dd6ada72fe65b6d15d729))
* **core:** preserve workspace peer version constraints ([8a92eec](https://github.com/ben-lau/deps-conflict-resolver/commit/8a92eec9b709f6e56e830c7402fb5cda779e672c))
* **core:** protect occupied alias installation slots ([f12a8df](https://github.com/ben-lau/deps-conflict-resolver/commit/f12a8df5d5df94f357c786a0ee7e95b61248c32a))
* **core:** publish dependency preparation failures atomically ([b11e462](https://github.com/ben-lau/deps-conflict-resolver/commit/b11e4621894735bec2ce9e2380e219d95136345b))
* **core:** revisit peer providers across entry scopes ([7e22e3a](https://github.com/ben-lau/deps-conflict-resolver/commit/7e22e3a369dd7984f1990e523a81d3496af1e747))
* **core:** verify exact scoped registries on Yarn Classic ([83e5313](https://github.com/ben-lau/deps-conflict-resolver/commit/83e5313ea7d199e015d0f262b62bb792f236a235))
* **core:** verify pnpm workspace injection sources ([c9196dc](https://github.com/ben-lau/deps-conflict-resolver/commit/c9196dc6bd6eb7501fab43950b9a140959b9ebf7))
* **core:** verify required peers from their actual consumers ([46b4858](https://github.com/ben-lau/deps-conflict-resolver/commit/46b4858b9dd60e94781262d8baf1298e5b9c467e))
* **vite:** fall back to directory polling when native watches fail ([0da839a](https://github.com/ben-lau/deps-conflict-resolver/commit/0da839ab50f7238a234ae57a2700333af91a57a3))
* **vite:** guard native watch against stale alias paths ([bfdab33](https://github.com/ben-lau/deps-conflict-resolver/commit/bfdab333e5e153093830c747af57a766ab9dfb58))
* **vite:** observe installed links through parent directories ([86dc069](https://github.com/ben-lau/deps-conflict-resolver/commit/86dc069a132744c0179ba74d1f40e2f4d4e90baf))
* **vite:** recheck missing package lookups before first build ([4f971a8](https://github.com/ben-lau/deps-conflict-resolver/commit/4f971a84530fe60af7d80233ebd748c93107ce82))
* **vite:** refresh production watch resolutions ([bd3175f](https://github.com/ben-lau/deps-conflict-resolver/commit/bd3175fbac6bd4d813e0b9e961b08527ef95ef71))
* **vite:** reject retired options when creating the plugin ([f4398a8](https://github.com/ben-lau/deps-conflict-resolver/commit/f4398a8a6c12a727c7f9cda2e9b23df6006e1ab0))
* **vite:** track installed package paths across watch builds ([6e31050](https://github.com/ben-lau/deps-conflict-resolver/commit/6e31050cf8fd7ff1cac3d31397de1ab70adf6a79))
* **vite:** track watch rebuilds by environment ([834c7bd](https://github.com/ben-lau/deps-conflict-resolver/commit/834c7bd570692f9830d8610ce46c8760e8ee23d7))
* **vite:** verify installed paths before publishing builds ([3933dad](https://github.com/ben-lau/deps-conflict-resolver/commit/3933dad6c9bab0ba7f7fd6fb356e43cc82ae0887))
* **vite:** watch installed providers and nearer slots ([b60fd01](https://github.com/ben-lau/deps-conflict-resolver/commit/b60fd01549c57612179c28d35b3d41f3d492eeac))
* **webpack:** isolate strict guards for child compilations ([ca24a28](https://github.com/ben-lau/deps-conflict-resolver/commit/ca24a285f7fec87c877e281995d77b451c7b6c87))


### Performance

* **core:** reuse physical lookups in analysis projection ([961a91e](https://github.com/ben-lau/deps-conflict-resolver/commit/961a91e330ed1a4aa93667e2953a394ba9663345))
* **vite:** filter guarded build and optimizer requests ([8ea4a55](https://github.com/ben-lau/deps-conflict-resolver/commit/8ea4a55445d90473a706879dc9880c24c4051134))
* **vite:** omit unused resolution hook for empty plans ([52533e1](https://github.com/ben-lau/deps-conflict-resolver/commit/52533e17a51dc51aa94f36ded0239644951df730))
* **webpack:** avoid allocations for unrelated requests ([14fe2f8](https://github.com/ben-lau/deps-conflict-resolver/commit/14fe2f842d1094fe9ac8b5c2c0e10a7c8e8c513e))
* **webpack:** fast-path unrelated module requests ([027871c](https://github.com/ben-lau/deps-conflict-resolver/commit/027871c27f48006ddf96c43e311964f0c56f05fe))


### Code Refactoring

* **core:** own watch inputs in one module ([e6acae3](https://github.com/ben-lau/deps-conflict-resolver/commit/e6acae3fa02d1563e05d82c0c11a42a173488a06))
* **core:** publish dependency generations atomically ([5633244](https://github.com/ben-lau/deps-conflict-resolver/commit/56332445fe5f76e85b9bd90df8604e71effe8846))
* **core:** remove name-based graph traversal ([a555205](https://github.com/ben-lau/deps-conflict-resolver/commit/a5552052f8462023a86e7fcd67f48e797d6d9187))
* **core:** share physical scope matching ([bbfa44c](https://github.com/ben-lau/deps-conflict-resolver/commit/bbfa44c9fafd910c6787cd1d93909546e9cd78be))
* retire preview plans and Vue source hints ([e4db1a0](https://github.com/ben-lau/deps-conflict-resolver/commit/e4db1a0eb01bee200034e6f77de0077616626d46))

## [1.6.3](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.6.2...v1.6.3) (2027-02-11)


### Bug Fixes

* **core:** preserve custom redirect origins ([c30b5dc](https://github.com/ben-lau/deps-conflict-resolver/commit/c30b5dc60dda725edaf5ccd1f550ea09bc10d875))
* **core:** reconsider conflicting peer providers ([5b22933](https://github.com/ben-lau/deps-conflict-resolver/commit/5b22933daed3c5997d64e4626ebf7854f243c2f7))

## [1.6.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.6.1...v1.6.2) (2027-02-09)


### Bug Fixes

* **core:** isolate published analysis results ([038eba9](https://github.com/ben-lau/deps-conflict-resolver/commit/038eba9d0e17ace82a0d18c2bb9ae06bc7dc709d))
* **core:** verify installed alias peer identity ([a76f45e](https://github.com/ben-lau/deps-conflict-resolver/commit/a76f45ef98949c5282b4b936c21b7447418dda36))
* **webpack:** retry preparation on the next build ([48a70d8](https://github.com/ben-lau/deps-conflict-resolver/commit/48a70d8e7a1d6f67c537270b7b53e21ddef1227b))

## [1.6.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.6.0...v1.6.1) (2027-02-06)


### Bug Fixes

* **core:** publish verified dependency preparation snapshots ([b9da8a0](https://github.com/ben-lau/deps-conflict-resolver/commit/b9da8a0c48a605d38d03976be4f7434f846f459b))
* **core:** resolve manifests from current package lookup paths ([cf88b34](https://github.com/ben-lau/deps-conflict-resolver/commit/cf88b341df58d58a2327edd3fcbc9cea4b5f8a46))
* **vite:** align resolution hooks across pre-bundlers ([c6dacc3](https://github.com/ben-lau/deps-conflict-resolver/commit/c6dacc3891efcea6d77ceafb99c3a5a1c2acbeab))
* **vite:** route resolver logs through the host logger ([c2f4b2d](https://github.com/ben-lau/deps-conflict-resolver/commit/c2f4b2d330581594f0d7070b4bb5d7798df42324))


### Performance

* **webpack:** reuse verified analysis during watch builds ([16068e9](https://github.com/ben-lau/deps-conflict-resolver/commit/16068e9a252bc656102d874d5117331fd0220d03))

## [1.6.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.5.2...v1.6.0) (2027-01-31)


### Features

* **core:** share resolver options through CLI config modules ([56dc3c4](https://github.com/ben-lau/deps-conflict-resolver/commit/56dc3c4536639bbfc41c6312d4a04ce5c093cf91))


### Bug Fixes

* **core:** honor workspace roots and registry settings ([3f83769](https://github.com/ben-lau/deps-conflict-resolver/commit/3f83769e89b3e76b4ae86e0e1f8e1551535b1bc2))
* **core:** keep dependency preparation ordered ([e011994](https://github.com/ben-lau/deps-conflict-resolver/commit/e0119940cfddbfe2f65753005459c9c6d0c51dbd))
* **core:** select aliases against effective peer providers ([0a0d92c](https://github.com/ben-lau/deps-conflict-resolver/commit/0a0d92cafd492b70f9aaa528e475ed20a4cef101))
* **core:** validate peers against installed package contexts ([fb937ea](https://github.com/ben-lau/deps-conflict-resolver/commit/fb937ea746d280419dc881ff56da3adaef436b98))
* **vite:** preserve scoped resolution across build and optimization ([7f23ac7](https://github.com/ben-lau/deps-conflict-resolver/commit/7f23ac71ea30dc9fa6260b3af9e19d95ae11efd5))
* **webpack:** tolerate compilers without cache hooks ([a32e74c](https://github.com/ben-lau/deps-conflict-resolver/commit/a32e74cba5c09d7df8edf2e21ca2e69c4a39ac17))


### Performance

* **core:** share resolution for verified sibling importers ([c4c863c](https://github.com/ben-lau/deps-conflict-resolver/commit/c4c863cfbcf2ebcebf24423332a488fb0b79cd7c))
* **vite:** filter unrelated resolver requests ([ca9e893](https://github.com/ben-lau/deps-conflict-resolver/commit/ca9e8938d50a11f78161ab0d1fe40181cc5b0d40))

## [1.5.2](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.5.1...v1.5.2) (2027-01-20)


### Bug Fixes

* **core:** allow owning workspace packages to satisfy host-undeclared peers ([b2f94fa](https://github.com/ben-lau/deps-conflict-resolver/commit/b2f94fafd1c02d6b46a46b176dde1251a173fe64))
* **core:** catch configured importer ambiguity during initialization ([da9d3a8](https://github.com/ben-lau/deps-conflict-resolver/commit/da9d3a8d18cdfe74346e856bb2fe6c147d4beb3c))
* **core:** harden shared-peer protocol resolution and nested pruning boundaries ([ec4b1f7](https://github.com/ben-lau/deps-conflict-resolver/commit/ec4b1f7052218b7ec4d0a154dc1b7602f2a7c117))
* **core:** keep descendant redirects without a compatible provider ([5eaea03](https://github.com/ben-lau/deps-conflict-resolver/commit/5eaea03817644792b29489ceda5fcd520130c06a))
* **core:** normalize installed peer requests across alias names ([18e36e2](https://github.com/ben-lau/deps-conflict-resolver/commit/18e36e2143ffc943fe1b47373a6666b42a2bc82f))
* **core:** prune incompatible aliases from descendant ties ([2c99f24](https://github.com/ben-lau/deps-conflict-resolver/commit/2c99f2411ca2e1314d7ceb24057b301c6a39535c))
* **core:** validate peer contexts against active alias rules ([c69ddf7](https://github.com/ben-lau/deps-conflict-resolver/commit/c69ddf7e24e4785c00bb9000532795d6fb45749e))
* **core:** verify workspace peer identity and avoid redundant snapshot realpaths ([88a99e3](https://github.com/ben-lau/deps-conflict-resolver/commit/88a99e34e955f0029b70ba784b6e0e18e9685b41))
* **vite:** preserve all reachable workspace routes in SSR builds ([9d2a266](https://github.com/ben-lau/deps-conflict-resolver/commit/9d2a26645b6a470bf26ecd460ebad62a3d5ae668))


### Performance

* **core:** retain canonical path cache across init and precompile peerOverrides ([9da90b3](https://github.com/ben-lau/deps-conflict-resolver/commit/9da90b3a550efc5900f8def4897820bce0affa36))

## [1.5.1](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.5.0...v1.5.1) (2027-01-10)


### Bug Fixes

* **core:** close peerOverrides pipeline across dependency graph and shared contexts ([d31c0bc](https://github.com/ben-lau/deps-conflict-resolver/commit/d31c0bcb6259fa1b3e0cbe685fc54e6a0c0ca871))
* **core:** isolate pruned descendants across nested node_modules and sibling aliases ([ad85cf5](https://github.com/ben-lau/deps-conflict-resolver/commit/ad85cf5bc05cadd0c408feb506c8315bb1d99d8d))
* **core:** preserve all workspace entry paths for shared physical roots ([5869c37](https://github.com/ben-lau/deps-conflict-resolver/commit/5869c3781e1935ba7397688cad963cd6ff9a722e))


### Performance

* **core:** cache canonical package paths and skip redundant shared-peer checks ([53c57b9](https://github.com/ben-lau/deps-conflict-resolver/commit/53c57b95f89c0496410dc1ed3f78fd022c08d51d))

## [1.5.0](https://github.com/ben-lau/deps-conflict-resolver/compare/v1.4.2...v1.5.0) (2027-01-06)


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
