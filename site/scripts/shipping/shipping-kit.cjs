const Vue = require('vue');
const { RateForm, runtimeVersion } = require('rate-form');

// Only plain data, a callback and a mount point cross the two runtimes.
function mountShipping(container, { quantity, labels, onQuote }) {
  const vm = new Vue({
    data: () => ({ quantity }),
    render(h) {
      return h(RateForm, {
        props: { quantity: this.quantity, labels },
        on: { quote: onQuote },
      });
    },
  });
  vm.$mount();
  container.appendChild(vm.$el);
  return {
    widgetVersion: Vue.version,
    formVersion: runtimeVersion,
    setQuantity(next) {
      vm.quantity = next;
    },
    unmount() {
      vm.$destroy();
      vm.$el.remove();
    },
  };
}

module.exports = { mountShipping };
