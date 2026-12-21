import wording from './paymentWording.json';

export type PaymentProvider = 'manual_mpesa' | 'intasend';
export const PAYMENT_PROVIDER = wording.provider as PaymentProvider;
/** What we say about paying. Change it in paymentWording.json, in all three copies. */
export const PAY = wording[PAYMENT_PROVIDER];
