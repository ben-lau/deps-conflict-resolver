# Changelog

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
