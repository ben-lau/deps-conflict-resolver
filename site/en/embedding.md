# Cross-version embedding

Try changing this order. The new order page uses **Vue 3 + Element Plus**. Its shipping widget depends on an older rate form built with **Vue 2 + Element UI**. Change the quantity and shipping method to see both sides update the same order.

<script setup>
import Embed from '../.vitepress/theme/Embed.vue'
</script>

<Embed />

## Verify both sides

1. **Pass the quantity to the widget.** Each item weighs 1 kg. Increase the quantity from 2 to 3 and watch the standard rate rise from ¥10 to ¥12.
2. **Send a quote back.** Keep 3 items, choose Express and add 1 kg of packaging. At ¥15 for the first kilogram and ¥4 for each additional kilogram, shipping comes to ¥27 and the total is ¥231.
3. **Unmount and remount.** The host keeps the 3 items. The shipping form resets to Standard with zero packaging weight and quotes the current quantity again.

## How the two versions coexist

```text
Order page → Element Plus                        → vue  (3.x)
          ↳ shipping-kit → rate-form → Element UI → vue2 (2.x)
```

The `shipping-kit` entry declares Vue `^2.7.0` as a peer. Its child `rate-form` uses Element UI buttons and a number input. Even the `require('vue')` call in the number input’s DOM utility needs a compatible runtime. Only `shipping-kit` needs to be configured as an entry. [Inspect this dependency chain](./lab.md?mode=scoped&from=element-ui)

The order is an interactive example. The two business packages are local examples. Vue, Element Plus and Element UI are real dependencies from the repository. Vue 3 renders the docs. The project’s Vite plugin builds the older widget offline and the page loads it on demand.

## Who connects the components?

The widget mounts into a DOM node provided by the host. Each side handles its own rendering and cleanup. The interface below passes ordinary numbers and callbacks. `labels` supplies the form text and `updateShipping` updates the host’s shipping amount.

```ts
const form = mountShipping(container, { quantity: 2, labels, onQuote: updateShipping });
form.setQuantity(3);
form.unmount();
```

The resolver handles module requests. Avoid sharing VNodes or framework instances across runtimes. Both UI kits can use the same CSS prefixes, so this page scopes styles to the example. Check styles and teardown separately for overlays mounted outside the container.

[Widget entry](https://github.com/ben-lau/deps-conflict-resolver/blob/main/site/scripts/shipping/shipping-kit.cjs) · [Rate form](https://github.com/ben-lau/deps-conflict-resolver/blob/main/site/scripts/shipping/rate-form.cjs) · [Integration tests in both directions](https://github.com/ben-lau/deps-conflict-resolver/blob/main/tests/integration/element-ui-element-plus.test.ts)
