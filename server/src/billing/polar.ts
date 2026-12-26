// The few Polar calls Shawarma makes, behind one interface: the real one on the official SDK and an in-memory fake
// for tests.
import { randomUUID } from 'node:crypto';
import { createPolar, type Environment } from '@polar-sh/sdk/2026-10';

export type PolarServer = Environment; // 'sandbox' | 'production'

export interface PolarSubscription {
  id: string;
  productId: string;
  /** Polar's subscription status: active, trialing, past_due, canceled, ... */
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  /** End of the trial, when the subscription has (or had) one. */
  trialEnd?: Date | null;
  /** What Polar charges each period, in the currency's cents, and the currency ('usd', 'sar'), when Polar says. */
  amount?: number | null;
  currency?: string | null;
}

export interface PolarCustomerState {
  /** Polar's own customer id. */
  customerId: string;
  /** Subscriptions that still matter: active and trialing (Polar's customer state) plus past_due ones. */
  subscriptions: PolarSubscription[];
}

export interface CheckoutInput {
  productId: string;
  /** Our user id; Polar keeps it as the customer's external id. */
  externalCustomerId: string;
  customerEmail: string;
  /** May contain {CHECKOUT_ID}, which Polar fills in. */
  successUrl: string;
  /** false: no trial on this checkout (the person had Pro's trial before). Unset: the product's trial. */
  allowTrial?: false;
  /** Whether the customer may type a discount code (Shawarma sends false: no codes). */
  allowDiscountCodes?: boolean;
  /** The customer's IP address, so Polar works out their country (and its tax) from it. */
  customerIpAddress?: string;
  /** The currency to charge in ('sar', 'usd'). Unset: Polar picks it from where the buyer is. */
  currency?: 'sar' | 'usd';
  /** The buyer's country (ISO alpha-2), so Polar works out the tax at once (riyal checkouts: 'SA'). */
  billingCountry?: string;
  /** Kept on the checkout and copied by Polar to the order it becomes (a track's id for "Take this track with you"). */
  metadata?: Record<string, string>;
}

/** A checkout Polar made: where the buyer goes, and what it will charge (cents; absent when Polar did not say). */
export interface CheckoutResult {
  id: string;
  url: string;
  currency?: string | null;
  /** The price before discounts and taxes. */
  amount?: number | null;
  netAmount?: number | null;
  taxAmount?: number | null;
  totalAmount?: number | null;
  /** 'inclusive': tax is inside the price; 'exclusive': added on top; null: not worked out yet. */
  taxBehavior?: string | null;
}

export type TaxBehaviorSetting = 'location' | 'inclusive' | 'exclusive';
/** A product's active fixed catalog prices as Polar has them, and the organization's default tax behaviour. */
export interface ProductPricing {
  prices: { currency: string; amountCents: number; taxBehavior: TaxBehaviorSetting | null }[];
  /** Null when no price needed it (each has its own), or it could not be read. */
  defaultTaxBehavior: TaxBehaviorSetting | null;
}

export interface PolarApi {
  createCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  /** What Polar charges for a product: its prices by currency, with their tax behaviour (billing/localPrice.ts). */
  getProductPricing(productId: string): Promise<ProductPricing>;
  /** A customer portal session for the customer whose external id is ours. */
  createPortalSession(input: { externalCustomerId: string; returnUrl?: string }): Promise<{ url: string }>;
  /** null when Polar has no customer with this external id (they never checked out). */
  getCustomerStateByExternalId(externalId: string): Promise<PolarCustomerState | null>;
  /**
   * Deletes the customer whose external id is ours (account deletion): Polar cancels their subscriptions
   * at once and clears the external id, so a new account with the same email can check out again. Polar
   * keeps the record for past orders (and its one-trial-per-person check). No customer: nothing to do.
   */
  deleteCustomerByExternalId(externalId: string): Promise<void>;
}

/** Polar has no customer (or object) for what we asked about. */
export class PolarNotFoundError extends Error {
  constructor(message = 'Not found in Polar') { super(message); this.name = 'PolarNotFoundError'; }
}

const statusOf = (e: unknown): number | undefined => {
  const s = (e as { statusCode?: unknown } | null)?.statusCode;
  return typeof s === 'number' ? s : undefined;
};

export interface RealPolarOptions {
  accessToken: string;
  server: PolarServer;
  /** Overrides the API base URL (the local fake Polar, devPolar.ts). */
  baseUrl?: string;
  /** Request timeout in seconds. */
  timeout?: number;
}

export function createPolarApi(opts: RealPolarOptions): PolarApi {
  const polar = createPolar({
    accessToken: opts.accessToken,
    environment: opts.server,
    ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}),
    timeout: opts.timeout ?? 15,
  });
  return {
    async createCheckout(input) {
      const c = await polar.checkouts.create({
        products: [input.productId],
        external_customer_id: input.externalCustomerId,
        customer_email: input.customerEmail,
        success_url: input.successUrl,
        ...(input.allowTrial === false ? { allow_trial: false } : {}),
        ...(input.allowDiscountCodes !== undefined ? { allow_discount_codes: input.allowDiscountCodes } : {}),
        ...(input.customerIpAddress ? { customer_ip_address: input.customerIpAddress } : {}),
        ...(input.currency ? { currency: input.currency } : {}),
        ...(input.billingCountry ? { customer_billing_address: { country: input.billingCountry as never } } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      });
      return {
        id: c.id, url: c.url, currency: c.currency, amount: c.amount, netAmount: c.net_amount, taxAmount: c.tax_amount,
        totalAmount: c.total_amount, taxBehavior: c.tax_behavior,
      };
    },
    async getProductPricing(productId) {
      const product = await polar.products.get(productId);
      const prices: ProductPricing['prices'] = [];
      for (const p of product.prices) {
        if (p.is_archived || p.amount_type !== 'fixed' || !('price_currency' in p)) continue;
        // a price made for one checkout is not what the next buyer gets
        if ('source' in p && p.source !== 'catalog') continue;
        prices.push({ currency: p.price_currency, amountCents: p.price_amount, taxBehavior: ('tax_behavior' in p ? p.tax_behavior : null) ?? null });
      }
      let defaultTaxBehavior: TaxBehaviorSetting | null = null;
      if (prices.some((p) => p.taxBehavior === null)) {
        defaultTaxBehavior = (await polar.organizations.get(product.organization_id)).default_tax_behavior ?? null;
      }
      return { prices, defaultTaxBehavior };
    },
    async createPortalSession(input) {
      try {
        const s = await polar.customerSessions.create({
          external_customer_id: input.externalCustomerId,
          ...(input.returnUrl ? { return_url: input.returnUrl } : {}),
        });
        return { url: s.customer_portal_url };
      } catch (e) {
        // 404, or 422 "Customer does not exist" when the external id was never a Polar customer
        if (statusOf(e) === 404 || (statusOf(e) === 422 && /Customer does not exist/.test(String((e as Error).message)))) {
          throw new PolarNotFoundError('Polar has no customer for this account');
        }
        throw e;
      }
    },
    async getCustomerStateByExternalId(externalId) {
      let state;
      try {
        state = await polar.customers.getStateExternal(externalId);
      } catch (e) {
        if (statusOf(e) === 404) return null;
        throw e;
      }
      const subs: PolarSubscription[] = state.active_subscriptions.map((s) => ({
        id: s.id,
        productId: s.product_id,
        status: String(s.status),
        currentPeriodStart: new Date(s.current_period_start),
        currentPeriodEnd: new Date(s.current_period_end),
        cancelAtPeriodEnd: s.cancel_at_period_end,
        trialEnd: s.trial_end ? new Date(s.trial_end) : null,
        amount: s.amount ?? null,
        currency: s.currency ?? null,
      }));
      // The customer state lists active and trialing subscriptions; a past_due one still earns a grace
      // period, so look those up too.
      const pastDue = await polar.subscriptions.list({ external_customer_id: externalId, status: 'past_due', limit: 10 });
      for (const s of pastDue.items) {
        if (subs.some((x) => x.id === s.id)) continue;
        subs.push({
          id: s.id,
          productId: s.product_id,
          status: s.status,
          currentPeriodStart: new Date(s.current_period_start),
          currentPeriodEnd: new Date(s.current_period_end),
          cancelAtPeriodEnd: s.cancel_at_period_end,
          trialEnd: s.trial_end ? new Date(s.trial_end) : null,
          amount: s.amount ?? null,
          currency: s.currency ?? null,
        });
      }
      return { customerId: state.id, subscriptions: subs };
    },
    async deleteCustomerByExternalId(externalId) {
      try {
        await polar.customers.deleteExternal(externalId);
      } catch (e) {
        if (statusOf(e) === 404) return;
        throw e;
      }
    },
  };
}

/** In-memory Polar for tests: set customer states, inspect the calls made. */
export class FakePolarApi implements PolarApi {
  readonly states = new Map<string, PolarCustomerState>();
  readonly checkouts: (CheckoutInput & { id: string; url: string })[] = [];
  readonly portalSessions: { externalCustomerId: string; returnUrl?: string }[] = [];
  readonly stateReads: string[] = [];
  readonly deletedCustomers: string[] = [];
  /** What getProductPricing answers per product (none: a product with one US dollar price is not assumed; it throws). */
  readonly pricing = new Map<string, ProductPricing>();
  readonly pricingReads: string[] = [];
  /** What the next checkouts say they charge (default: nothing, like a Polar that did not say). */
  checkoutMoney: Omit<CheckoutResult, 'id' | 'url'> | ((input: CheckoutInput) => Omit<CheckoutResult, 'id' | 'url'>) = {};
  /** When set, the next call throws this error (then clears it). */
  failNext: Error | null = null;

  setState(externalId: string, state: PolarCustomerState | null): void {
    if (state) this.states.set(externalId, state); else this.states.delete(externalId);
  }

  private maybeFail() {
    const e = this.failNext;
    this.failNext = null;
    if (e) throw e;
  }

  async createCheckout(input: CheckoutInput) {
    this.maybeFail();
    const id = randomUUID();
    const out = { ...input, id, url: `https://fake-polar.test/checkout/${id}` };
    this.checkouts.push(out);
    return { id, url: out.url, ...(typeof this.checkoutMoney === 'function' ? this.checkoutMoney(input) : this.checkoutMoney) };
  }

  async getProductPricing(productId: string) {
    this.maybeFail();
    this.pricingReads.push(productId);
    const p = this.pricing.get(productId);
    if (!p) throw new PolarNotFoundError('No such product');
    return structuredClone(p);
  }

  async createPortalSession(input: { externalCustomerId: string; returnUrl?: string }) {
    this.maybeFail();
    const state = this.states.get(input.externalCustomerId);
    if (!state) throw new PolarNotFoundError('Polar has no customer for this account');
    this.portalSessions.push(input);
    return { url: `https://fake-polar.test/portal/${state.customerId}` };
  }

  async getCustomerStateByExternalId(externalId: string) {
    this.maybeFail();
    this.stateReads.push(externalId);
    const s = this.states.get(externalId);
    return s ? structuredClone(s) : null;
  }

  async deleteCustomerByExternalId(externalId: string) {
    this.maybeFail();
    if (this.states.delete(externalId)) this.deletedCustomers.push(externalId);
  }
}
