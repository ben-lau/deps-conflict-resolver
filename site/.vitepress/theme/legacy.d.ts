declare module '*generated/legacy.mjs' {
  export function mountShipping(
    container: HTMLElement,
    options: {
      quantity: number;
      labels: Record<'standard' | 'express' | 'packaging' | 'less' | 'more', string>;
      onQuote: (fee: number) => void;
    },
  ): {
    widgetVersion: string;
    formVersion: string;
    setQuantity: (quantity: number) => void;
    unmount: () => void;
  };
}
