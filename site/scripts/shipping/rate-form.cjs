const Vue = require('vue');
const ElButton = require('element-ui/lib/button').default;
const ElInputNumber = require('element-ui/lib/input-number').default;

const RateForm = Vue.extend({
  props: { quantity: Number, labels: Object },
  data: () => ({ express: false, extra: 0 }),
  computed: {
    fee() {
      const additional = this.quantity + this.extra - 1;
      return this.express ? 15 + additional * 4 : 8 + additional * 2;
    },
  },
  watch: {
    fee: {
      immediate: true,
      handler(fee) {
        this.$emit('quote', fee);
      },
    },
  },
  render(h) {
    const { labels, extra } = this;
    const button = (text, onClick, attrs = {}, disabled = false) =>
      h(ElButton, { props: { disabled }, attrs, on: { click: onClick } }, [text]);
    return h('div', { class: 'rates' }, [
      h(
        'div',
        { class: 'service' },
        [false, true].map((express) =>
          button(
            express ? labels.express : labels.standard,
            () => {
              this.express = express;
            },
            { 'aria-pressed': String(this.express === express) },
          ),
        ),
      ),
      h('div', { class: 'packaging' }, [
        h('span', [labels.packaging]),
        h('div', { class: 'counter' }, [
          button(
            '−',
            () => {
              this.extra--;
            },
            { 'aria-label': labels.less },
            extra === 0,
          ),
          h(ElInputNumber, {
            props: {
              controls: false,
              value: extra,
              min: 0,
              max: 9,
              precision: 0,
              label: labels.packaging,
            },
            on: {
              input: (n) => {
                this.extra = n ?? 0;
              },
            },
          }),
          button(
            '+',
            () => {
              this.extra++;
            },
            { 'aria-label': labels.more },
            extra === 9,
          ),
        ]),
      ]),
      h('div', { class: 'estimate' }, [
        h('span', [
          this.quantity + extra + ' kg · ' + (this.express ? labels.express : labels.standard),
        ]),
        h('b', ['¥' + this.fee]),
      ]),
    ]);
  },
});

module.exports = { RateForm, runtimeVersion: Vue.version };
