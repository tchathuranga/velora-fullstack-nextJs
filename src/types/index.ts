export type PaymentMethod = "cod" | "bank_transfer";

export type SellerStatus = "active" | "rejected" | "limited" | "under_review";

export type BuyerStatus = "active" | "limited";

export interface Address {
  fullName: string;
  street: string;
  city: string;
  province: string;
  phone1: string;
  phone2: string;
  zipCode: string;
  email?: string;
}

export interface BankDetails {
  name: string;
  accountNumber: string;
  bankName: string;
  branch: string;
  contactNumber: string;
}

export interface StoreStats {
  activeListings: number;
  orders: number;
  unsoldListings: number;
  orderAmount: number;
}

export interface Store {
  id: string;
  slug: string;
  storeName: string;
  businessName: string;
  fullName: string;
  address: string;
  /** Empty for stores registered before it was asked for, until the seller adds it. */
  city: string;
  telephone: string;
  email: string;
  aboutStore: string;
  createdAt: string;
  status: SellerStatus;
  bankDetails: BankDetails;
  bankDetailsOptional?: BankDetails;
  /** Owner and admins only: saved bank details can't be decrypted with the server's key. The unreadable ones are left blank above. */
  bankDetailsUnreadable?: boolean;
  stats: StoreStats;
  coverColor: string;
  profileColor: string;
  /** Uploaded images (Cloudinary); the colours above are the fallback. */
  coverImage?: string;
  profileImage?: string;
  /** Vacation mode: listings are hidden and can't be bought; messages still work. */
  vacationMode?: boolean;
  /** Set when won.lk has limited selling (e.g. an unpaid negative balance): listings are hidden. */
  sellingLimited?: boolean;
  followers?: number;
}

export interface SpecEntry {
  label: string;
  value: string;
}

export interface Subcategory {
  id: string;
  name: string;
  slug: string;
  /** The permanent "Other" subcategory: it can't be renamed or removed. */
  protected?: boolean;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  /** Admin-uploaded photo; when absent the storefront uses a built-in themed photo. */
  imageUrl?: string;
  /** The permanent "Other" category: it can't be renamed or removed. */
  protected?: boolean;
  subcategories: Subcategory[];
}

export interface Banner {
  id: string;
  title: string;
  subtitle: string;
  /** Admin-uploaded image data URL; falls back to a gradient placeholder when absent. */
  imageUrl?: string;
  /** Image shown on phones instead of `imageUrl`; when absent phones use `imageUrl`. */
  mobileImageUrl?: string;
}

export interface VariationAttribute {
  name: string;
  options: string[];
}

export interface VariationCombination {
  id: string;
  values: Record<string, string>;
  quantity: number;
  price: number;
  /** The variation's original price while it is on sale (shown crossed out next to `price`). */
  compareAtPrice?: number;
}

export interface ProductVariations {
  attributes: VariationAttribute[];
  /** Photos per option value (e.g. "Blue" → several URLs), shown in the gallery when a matching variation is chosen. */
  images: Record<string, string[]>;
  combinations: VariationCombination[];
}

export type ProductStatus = "active" | "ended";

export interface Product {
  id: string;
  /** "ended" listings are hidden from the public marketplace and shown in the seller's Unsold section. */
  status: ProductStatus;
  slug: string;
  title: string;
  storeId: string;
  price: number;
  quantity: number;
  brand?: string;
  condition?: string;
  size?: string;
  color?: string;
  packageInclude?: string;
  customSpecs: SpecEntry[];
  description: string;
  handlingTime: string;
  deliveryTime: string;
  /** Shipping for the first unit, in LKR; ignored when freeDelivery is true. */
  deliveryFee?: number;
  /** Shipping for each additional unit of this listing in the same order. */
  extraDeliveryFee?: number;
  freeDelivery?: boolean;
  /** The seller accepts returns within 30 days. */
  returnsAccepted: boolean;
  /** Total units sold across all orders. */
  soldCount: number;
  /** The original price while the listing is on sale (it is then shown crossed out next to `price`). */
  compareAtPrice?: number;
  /** When the sale ends (ISO); absent for a sale with no end date. */
  saleEndsAt?: string;
  /** For listings with variations where only some variations are on sale: the biggest discount (%) among them. */
  maxDiscountPercent?: number;
  /** When this listing last sold (ISO); absent if it has never sold. Drives "Today's deal". */
  lastSoldAt?: string;
  paymentMethods: PaymentMethod[];
  location: string;
  categoryId?: string;
  subcategoryId?: string;
  icon: string;
  galleryCount: number;
  /**
   * Uploaded photo data URLs; falls back to the icon placeholder when absent. List endpoints only
   * include the first photo (galleryCount has the real total); the single-product endpoint has all.
   */
  images?: string[];
  tags: Array<"trending" | "new" | "deal" | "sale" | "recent">;
  rating: number;
  reviewCount: number;
  createdAt: string;
  variations?: ProductVariations;
  /** Single-product responses only: the store is on vacation, so the listing can't be bought right now. */
  storeOnVacation?: boolean;
}

export interface OrderItem {
  /** Order line id (an order may hold several lines of the same product, one per variation). */
  id: string;
  productId: string;
  title: string;
  price: number;
  quantity: number;
  icon: string;
  storeId: string;
  /** Attribute selections made by the buyer, e.g. { Color: "Blue", Size: "Medium" }. */
  variation?: Record<string, string>;
  variationId?: string;
  /** Shipping charged on this line (a listing's shipping is attached to its first line in the order). */
  shippingCost: number;
  /** Courier details, added by the seller once shipped. */
  trackingNumber?: string;
  courierName?: string;
  /** Last date (YYYY-MM-DD, Sri Lanka time) the seller should ship this line by. */
  shipBy?: string;
  /** Latest delivery date (YYYY-MM-DD) promised at purchase: handling time + delivery time. */
  estimatedDelivery?: string;
  cancelledAt?: string;
  /** The buyer confirmed they received the package (no refund can be requested afterwards). */
  receivedConfirmedAt?: string;
  /** Bank transfer: won.lk has received the buyer's payment for this line (always true for cash on delivery). */
  paymentReceived?: boolean;
  /** Cancellation / refund / return cases opened for this line, newest first. */
  cases?: CaseSummary[];
  reported?: boolean;
  /** The buyer is asking the seller about a missing package and has not applied for a refund (yet). */
  enquiry?: {
    /** The seller answered: the buyer must write back by then, or the package is taken as received. */
    replyBy?: string;
  };
}

export type CaseKind = "cancel" | "refund" | "return";

export type CaseStatus =
  | "open"
  | "awaiting_buyer"
  | "awaiting_return_shipment"
  | "awaiting_bank_details"
  | "awaiting_admin_refund"
  | "rearranging"
  | "completed"
  | "declined"
  | "closed"
  | "cancelled";

export interface CaseSummary {
  id: string;
  kind: CaseKind;
  status: CaseStatus;
  resolution?: string;
}

export interface RefundBankDetails {
  accountHolder: string;
  accountNumber: string;
  bankName: string;
  branchName: string;
  telephone: string;
}

/** A buyer's order cancellation (CNL-), refund for an item not received (REF-) or return (RET-) request. */
export interface OrderCase extends CaseSummary {
  orderId: string;
  orderItemId: string;
  storeId: string;
  storeName: string;
  storeSlug: string;
  buyerId: string;
  buyerUsername: string;
  productId?: string;
  productSlug?: string;
  productTitle: string;
  icon: string;
  quantity: number;
  paymentMethod: PaymentMethod;
  /** Bank transfer: an admin marked the payment as received. Always true for cash on delivery. */
  paymentReceived: boolean;
  itemAmount: number;
  shippingCost: number;
  feeAmount: number;
  /** What the seller would have earned: item + shipping − won.lk fee. */
  sellerEarning: number;
  reason: string;
  details: string;
  images: string[];
  buyerRequirement?: string;
  refundMethod?: "bank_transfer";
  approvedBy?: "seller" | "admin";
  /** The seller missed their deadline (to answer, or to send the re-arranged package), so won.lk can issue the refund. */
  escalated: boolean;
  sellerDeadline?: string;
  buyerDeadline?: string;
  buyerContinued: boolean;
  /** Refund: the seller chose "Message to buyer" at least once. */
  sellerMessaged: boolean;
  trackingNumber?: string;
  courierName?: string;
  estimatedDelivery?: string;
  returnTrackingNumber?: string;
  returnCourierName?: string;
  returnCost?: number;
  sellerTrackingNumber?: string;
  sellerCourierName?: string;
  dispatchBy?: string;
  /** The listing's handling time, in days. */
  handlingDays?: { min: number; max: number };
  hasBankDetails: boolean;
  /** Admins only. */
  bankDetails?: RefundBankDetails;
  /** Admins only: the buyer sent bank details, but they can't be decrypted with the server's key. */
  bankDetailsUnreadable?: boolean;
  refundAmount?: number;
  /** For an accepted return: where the buyer sends the package. */
  returnAddress?: { fullName: string; businessName: string; address: string; city: string; telephone: string };
  /** The buyer–seller messages about this case (admins and the seller). */
  conversation?: Message[];
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export type OrderStatus = "processing" | "shipped" | "delivered" | "cancelled";

export interface Order {
  id: string;
  buyerName: string;
  /** The buyer's unique username — shown instead of their name everywhere except the delivery address. */
  buyerUsername: string;
  items: OrderItem[];
  subtotal: number;
  deliveryCost: number;
  total: number;
  paymentMethod: PaymentMethod;
  billing: Address;
  orderNote?: string;
  saveAddress: boolean;
  status: OrderStatus;
  createdAt: string;
  trackingSteps: { label: string; done: boolean; date?: string }[];
  /** Seller view of a bank-transfer order won.lk has not received payment for yet. */
  awaitingPayment?: boolean;
  /** Seller view: the buyer's name and address are withheld (payment awaited, or the order was cancelled unpaid). */
  addressHidden?: boolean;
}

/** One row of the admin's Orders list. */
export interface AdminOrderSummary {
  id: string;
  createdAt: string;
  status: OrderStatus;
  /** Missing when the buyer's account was deleted. */
  buyerId?: string;
  buyerUsername: string;
  /** The name on the delivery address. */
  buyerName: string;
  total: number;
  paymentMethod: PaymentMethod;
  items: { title: string; quantity: number }[];
  stores: { id: string; name: string }[];
  /** Bank transfer: won.lk has not received the payment for every line yet. */
  awaitingPayment: boolean;
  openCases: number;
  reported: boolean;
}

export interface AdminOrdersPage {
  items: AdminOrderSummary[];
  /** How many orders match in all (not just on this page). */
  total: number;
}

export interface AdminOrderStore {
  id: string;
  slug: string;
  storeName: string;
  businessName: string;
  sellerName: string;
  telephone: string;
  email: string;
  address: string;
  city: string;
  status: SellerStatus;
}

/** What the admin's order page adds to an order line (`itemId` is the order item's id). */
export interface AdminOrderLine {
  itemId: string;
  productSlug?: string;
  productImage?: string;
  shippedAt?: string;
  trackingUpdatedAt?: string;
  /** When the buyer asked the seller about a missing package (while that is still open). */
  enquiryAt?: string;
  payment?: SellerTransaction & {
    confirmedAt?: string;
    closedAt?: string;
    payout?: { kind: SellerPayout["kind"]; paidAt: string; receivedAt?: string };
  };
  report?: Pick<PurchaseReport, "id" | "issue" | "createdAt" | "reviewedAt" | "reviewNote">;
  /** The buyer's review of the product. */
  feedback?: { rating: number; comment: string; createdAt: string };
}

export interface AdminOrderThread {
  id: string;
  /** store = buyer and seller; support = buyer and won.lk; seller_support = seller and won.lk. */
  kind: "store" | "support" | "seller_support";
  storeId?: string;
  storeName?: string;
  messages: Message[];
}

export interface AdminOrderHistoryEntry {
  at: string;
  label: string;
  detail?: string;
  by?: string;
}

/** Everything connected to one order, for admins. */
export interface AdminOrderDetail {
  order: Order;
  /** Missing when the buyer's account was deleted. */
  buyer?: { id: string; username: string; name: string; email: string; status: BuyerStatus; joinedAt: string; orderCount: number };
  stores: AdminOrderStore[];
  lines: AdminOrderLine[];
  cases: OrderCase[];
  /** Corrections of the sellers' balances caused by this order's requests. */
  adjustments: SellerAdjustment[];
  threads: AdminOrderThread[];
  /** Oldest first. */
  history: AdminOrderHistoryEntry[];
}

export type AdminUserRole = "admin" | "seller" | "buyer";

export interface AdminUser {
  id: string;
  username: string;
  email: string;
  name: string;
  role: AdminUserRole;
  status: BuyerStatus;
  createdAt: string;
}

export interface Buyer {
  id: string;
  /** Unique username — how the buyer is identified across orders, messages and reviews. */
  username: string;
  name: string;
  email: string;
  registered: boolean;
  status: BuyerStatus;
  savedAddress: boolean;
  address?: Address;
}

export interface SellerTransaction {
  id: string;
  storeId: string;
  productTitle: string;
  paymentMethod: PaymentMethod;
  amount: number;
  /** Commission rate and amount charged when the sale was made (they do not change if the rate later does). */
  feeRate: number;
  feeAmount: number;
  confirmed: boolean;
  /** Set once an admin payout has settled this payment. */
  payoutId?: string;
  createdAt: string;
  /** cancelled = no money moved; refunded = the buyer got the money back. Both leave the balance. */
  status: "active" | "cancelled" | "refunded";
  /** An open cancellation / refund / return case holds this payment back from the balance. */
  onHold: boolean;
  caseId?: string;
  orderId: string;
  /** Bank transfer: the buyer has sent won.lk a photo (the payment receipt) since ordering. */
  receiptSent?: boolean;
  /** Bank transfer still not received after the 2 days: an admin can cancel it ("Not received"). */
  overdue?: boolean;
  storeName?: string;
  shippingCost: number;
}

export interface SellerAdjustment {
  id: string;
  storeId: string;
  caseId?: string;
  amount: number;
  note: string;
  payoutId?: string;
  createdAt: string;
}

export interface SellerPayout {
  id: string;
  storeId: string;
  kind: "payout" | "settlement";
  amount: number;
  paidAt: string;
  receivedAt?: string;
  transactions: SellerTransaction[];
  adjustments: SellerAdjustment[];
}

export interface StoreBalance {
  /** Net sale from bank transfer (received, not on hold) in the current period. */
  bankNet: number;
  /** won.lk fees on cash-on-delivery sales in the current period. */
  codFees: number;
  adjustments: number;
  /** bankNet − codFees + adjustments; can be negative. */
  available: number;
  onHold: number;
  /** Bank-transfer payments won.lk has not received yet. */
  awaitingPayment: number;
  negativeSince?: string;
  /** 7 days after the balance went negative. */
  settleBy?: string;
}

/** A store's Payment Overview (seller) / payment details (admin). */
export interface PaymentOverview {
  storeId: string;
  storeName: string;
  storeSlug: string;
  balance: StoreBalance;
  nextPayoutDate: string;
  sellingLimited: boolean;
  /** Current period. */
  transactions: SellerTransaction[];
  adjustments: SellerAdjustment[];
  /** Payouts won.lk made that the seller has not confirmed yet, newest first. They join `history` once confirmed. */
  pendingReceipts: SellerPayout[];
  /** Completed periods from the last 3 months, newest first. */
  history: SellerPayout[];
  adminBankAccounts: AdminBankAccount[];
}

export interface PurchaseReport {
  id: string;
  orderId: string;
  orderItemId: string;
  storeId: string;
  storeName: string;
  buyerId: string;
  buyerUsername: string;
  productTitle: string;
  price: number;
  shippingCost: number;
  trackingNumber?: string;
  courierName?: string;
  estimatedDelivery?: string;
  issue: string;
  createdAt: string;
  /** When an admin marked it as reviewed, and what they did about it. */
  reviewedAt?: string;
  reviewNote?: string;
}

export interface FollowedStore {
  storeId: string;
  slug: string;
  storeName: string;
  profileImage?: string;
  vacationMode: boolean;
  notify: boolean;
  followedAt: string;
}

export interface MessageContext {
  product?: { id: string; slug: string; title: string; image?: string };
  order?: { id: string };
}

/** A button on a Won.lk system message, e.g. "Manage Cancel Requests". */
export interface MessageAction {
  label: string;
  href: string;
}

export interface Message extends MessageContext {
  id: string;
  sender: "buyer" | "seller" | "admin";
  text: string;
  images: string[];
  timestamp: string;
  action?: MessageAction;
  caseId?: string;
}

export interface AppNotification {
  id: string;
  type: "message" | "order" | "return" | "refund" | "cancellation" | "store" | "payment";
  title: string;
  body: string;
  link: string;
  read: boolean;
  createdAt: string;
}

export interface Conversation {
  id: string;
  buyerId: string;
  /** The buyer's unique username. */
  buyerName: string;
  storeId: string;
  storeName: string;
  /** True for a buyer's thread with the won.lk admin team (no store; `storeName` is "Won.lk Support"). */
  support?: boolean;
  /** Support threads: whether it is a buyer's or a seller's thread with the won.lk team. */
  party?: "buyer" | "seller";
  /** A seller's support thread (admin view): the store it belongs to. */
  sellerStoreName?: string;
  sellerStoreSlug?: string;
  /** The store is on vacation (shown in the chat). */
  storeOnVacation?: boolean;
  messages: Message[];
}

export interface Feedback {
  id: string;
  productId: string;
  buyerName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface SiteContact {
  email: string;
  phone: string;
  whatsapp: string;
}

export interface AdminBankAccount {
  label: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  branch: string;
}

export interface SiteConfig {
  siteContact: SiteContact;
  adminBankAccounts: AdminBankAccount[];
}
