import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { AuthUser } from "@/types/auth";
import type {
  AdminOrderDetail,
  AdminOrdersPage,
  AdminUser,
  AppNotification,
  Address,
  Banner,
  Buyer,
  BuyerStatus,
  CaseKind,
  Category,
  Conversation,
  Feedback,
  FollowedStore,
  Message,
  Order,
  OrderCase,
  OrderStatus,
  PaymentMethod,
  PaymentOverview,
  PurchaseReport,
  RefundBankDetails,
  StoreBalance,
  Product,
  ProductStatus,
  ProductVariations,
  SellerStatus,
  SiteConfig,
  SpecEntry,
  Store,
  Subcategory,
} from "@/types";

/** Everything scoped to the signed-in account — refetched whenever someone logs in or out. */
const USER_TAGS = [
  "MyStore",
  "Orders",
  "Order",
  "MyProducts",
  "Notifications",
  "Wishlist",
  "Conversations",
  "AdminStores",
  "AdminBuyers",
  "AdminUsers",
  "Payments",
  "Cases",
  "SellerPayments",
  "Follows",
  "Reports",
  "Balances",
] as const;

export interface RegisterInput {
  name: string;
  username: string;
  email: string;
  password: string;
}

export interface BankInput {
  name: string;
  accountNumber: string;
  bankName: string;
  branch: string;
  contactNumber: string;
}

export interface CreateStoreInput {
  businessName: string;
  fullName: string;
  address: string;
  city: string;
  telephone: string;
  email: string;
  aboutStore: string;
  bankDetails: BankInput;
  bankDetailsOptional?: BankInput;
  /** Cloudinary URLs of the photos chosen while registering. */
  profileImage?: string;
  coverImage?: string;
}

export interface ProductsPage {
  items: Product[];
  /** How many products match in all (not just on this page). */
  total: number;
}

export interface ProductsPageArgs {
  section?: "new" | "deal" | "sale";
  ids?: string[];
  categoryId?: string;
  storeId?: string;
  limit?: number;
  offset?: number;
}

export interface AdminOrdersArgs {
  q?: string;
  /** YYYY-MM-DD (Sri Lanka time), both included. */
  from?: string;
  to?: string;
  buyerId?: string;
  storeId?: string;
  status?: OrderStatus;
  limit: number;
  offset: number;
}

export const ON_SALE_PAGE_SIZE = 12;

export interface CreateProductInput {
  title: string;
  categoryId: string | null;
  subcategoryId: string | null;
  price: number;
  quantity: number;
  brand: string;
  condition: string;
  size?: string;
  color?: string;
  packageInclude?: string;
  customSpecs: SpecEntry[];
  description: string;
  handlingTime: string;
  deliveryTime: string;
  freeDelivery: boolean;
  deliveryFee: number;
  extraDeliveryFee: number;
  returnsAccepted: boolean;
  paymentMethods: PaymentMethod[];
  location: string;
  images: string[];
  /** Original price while on sale (must be above `price`); omit or null for a normal listing. */
  compareAtPrice?: number | null;
  /** ISO 8601 end of the sale; omit or null for no end date. */
  saleEndsAt?: string | null;
  variations: ProductVariations | null;
}

export interface PlaceOrderInput {
  items: { productId: string; variationId?: string; quantity: number }[];
  paymentMethod: PaymentMethod;
  billing: Omit<Address, "email"> & { email?: string };
  orderNote?: string;
  saveAddress: boolean;
}

/** One row of the admin's seller payments menu. */
export interface StorePaymentSummary {
  storeId: string;
  storeName: string;
  storeSlug: string;
  sellingLimited: boolean;
  /** A payout was sent and the seller has not confirmed receiving it yet. */
  awaitingReceipt: boolean;
  lastPaidAt?: string;
  balance: StoreBalance;
}

export interface NegativeBalanceRow {
  storeId: string;
  storeName: string;
  storeSlug: string;
  sellerName: string;
  telephone: string;
  email: string;
  amount: number;
  negativeSince?: string;
  settleBy?: string;
  overdue: boolean;
  sellingLimited: boolean;
  status: "outstanding" | "settled";
}

export interface NegativeBalances {
  outstanding: NegativeBalanceRow[];
  settled: { storeId: string; storeName: string; amount: number; settledAt: string }[];
}

export interface ReportGroup {
  storeId: string;
  storeName: string;
  storeSlug: string;
  count: number;
  /** How many of them no admin has reviewed yet. */
  toReview: number;
  reports: PurchaseReport[];
}

export type OpenCaseInput =
  | { kind: "cancel"; orderItemId: string; reason: string; reasonOther?: string; refundMethod: "bank_transfer" }
  | { kind: "refund"; orderItemId: string; details: string; images: string[] }
  | {
      kind: "return";
      orderItemId: string;
      reason: string;
      reasonOther?: string;
      details: string;
      images: string[];
      buyerRequirement: "refund" | "rearrange";
    };

export type CaseActionInput =
  | { action: "accept" | "decline_message" | "message_buyer" | "rearrange" | "continue" | "received" | "cancel_request" | "approve" | "refund_issued" | "payment_not_received" }
  | { action: "decline_shipped" | "rearranged"; trackingNumber: string; courierName: string }
  | { action: "return_shipment"; trackingNumber: string; courierName: string; returnCost: number }
  | { action: "bank_details"; bankDetails: RefundBankDetails }
  | { action: "reject"; reason: string };

export interface FollowState {
  following: boolean;
  notify: boolean;
  followers: number;
}

const CASE_CHANGES = ["Cases", "Orders", "Order", "Conversations", "Payments", "SellerPayments", "Notifications"] as const;

type SessionResponse = { user: AuthUser | null };

/** A mutation's result, or null when it failed: the page that sent it shows the error, so the cache is just left alone. */
const settled = <T>(queryFulfilled: PromiseLike<T>): Promise<T | null> => Promise.resolve(queryFulfilled).catch(() => null);

export const api = createApi({
  reducerPath: "api",
  baseQuery: fetchBaseQuery({ baseUrl: "/api" }),
  tagTypes: [
    "Session",
    "Stores",
    "Categories",
    "Banners",
    "Products",
    "Product",
    "Feedback",
    "Site",
    ...USER_TAGS,
  ],
  endpoints: (build) => ({
    // ───────────── Auth & account ─────────────
    getSession: build.query<AuthUser | null, void>({
      query: () => "/auth/me",
      transformResponse: (res: SessionResponse) => res.user,
      providesTags: ["Session"],
    }),
    login: build.mutation<AuthUser | null, { identifier: string; password: string }>({
      query: (body) => ({ url: "/auth/login", method: "POST", body }),
      transformResponse: (res: SessionResponse) => res.user,
      invalidatesTags: [...USER_TAGS],
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        const result = await settled(queryFulfilled);
        if (result) dispatch(api.util.upsertQueryData("getSession", undefined, result.data));
      },
    }),
    register: build.mutation<AuthUser | null, RegisterInput>({
      query: (body) => ({ url: "/auth/register", method: "POST", body }),
      transformResponse: (res: SessionResponse) => res.user,
      invalidatesTags: [...USER_TAGS],
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        const result = await settled(queryFulfilled);
        if (result) dispatch(api.util.upsertQueryData("getSession", undefined, result.data));
      },
    }),
    adminLogin: build.mutation<AuthUser | null, { username: string; password: string }>({
      query: (body) => ({ url: "/auth/admin-login", method: "POST", body }),
      transformResponse: (res: SessionResponse) => res.user,
      invalidatesTags: [...USER_TAGS],
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        const result = await settled(queryFulfilled);
        if (result) dispatch(api.util.upsertQueryData("getSession", undefined, result.data));
      },
    }),
    logout: build.mutation<{ ok: true }, void>({
      query: () => ({ url: "/auth/logout", method: "POST" }),
      invalidatesTags: [...USER_TAGS],
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        if (await settled(queryFulfilled)) dispatch(api.util.upsertQueryData("getSession", undefined, null));
      },
    }),
    saveAddress: build.mutation<AuthUser | null, Address>({
      query: (body) => ({ url: "/account/address", method: "PUT", body }),
      transformResponse: (res: SessionResponse) => res.user,
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        const result = await settled(queryFulfilled);
        if (result) dispatch(api.util.upsertQueryData("getSession", undefined, result.data));
      },
    }),

    updateProfileImages: build.mutation<AuthUser | null, { avatarUrl?: string | null; coverUrl?: string | null }>({
      query: (body) => ({ url: "/account/profile", method: "PATCH", body }),
      transformResponse: (res: SessionResponse) => res.user,
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        const result = await settled(queryFulfilled);
        if (result) dispatch(api.util.upsertQueryData("getSession", undefined, result.data));
      },
    }),

    // ───────────── Stores ─────────────
    getStores: build.query<Store[], void>({ query: () => "/stores", providesTags: ["Stores"] }),
    getMyStore: build.query<Store | null, void>({
      query: () => "/stores/mine",
      transformResponse: (res: { store: Store | null }) => res.store,
      providesTags: ["MyStore"],
    }),
    updateStoreImages: build.mutation<Store | null, { profileImage?: string | null; coverImage?: string | null }>({
      query: (body) => ({ url: "/stores/mine", method: "PATCH", body }),
      transformResponse: (res: { store: Store | null }) => res.store,
      invalidatesTags: ["MyStore", "Stores"],
    }),
    updateStoreCity: build.mutation<Store | null, string>({
      query: (city) => ({ url: "/stores/mine", method: "PATCH", body: { city } }),
      transformResponse: (res: { store: Store | null }) => res.store,
      invalidatesTags: ["MyStore"],
    }),
    createStore: build.mutation<Store, CreateStoreInput>({
      query: (body) => ({ url: "/stores", method: "POST", body }),
      transformResponse: (res: { store: Store }) => res.store,
      invalidatesTags: ["MyStore", "Session", "AdminStores"],
    }),
    getAdminStores: build.query<Store[], void>({ query: () => "/admin/stores", providesTags: ["AdminStores"] }),
    setStoreStatus: build.mutation<Store, { id: string; status: SellerStatus }>({
      query: ({ id, status }) => ({ url: `/admin/stores/${id}`, method: "PATCH", body: { status } }),
      invalidatesTags: ["AdminStores", "Stores", "Products", "Session"],
    }),

    // ───────────── Categories ─────────────
    getCategories: build.query<Category[], void>({ query: () => "/categories", providesTags: ["Categories"] }),
    addCategory: build.mutation<Category, { name: string }>({
      query: (body) => ({ url: "/admin/categories", method: "POST", body }),
      invalidatesTags: ["Categories"],
    }),
    renameCategory: build.mutation<void, { id: string; name?: string; imageUrl?: string | null }>({
      query: ({ id, ...body }) => ({ url: `/admin/categories/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Categories"],
    }),
    deleteCategory: build.mutation<void, string>({
      query: (id) => ({ url: `/admin/categories/${id}`, method: "DELETE" }),
      invalidatesTags: ["Categories", "Products"],
    }),
    addSubcategory: build.mutation<Subcategory, { categoryId: string; name: string }>({
      query: ({ categoryId, name }) => ({ url: `/admin/categories/${categoryId}/subcategories`, method: "POST", body: { name } }),
      invalidatesTags: ["Categories"],
    }),
    renameSubcategory: build.mutation<void, { categoryId: string; subcategoryId: string; name: string }>({
      query: ({ categoryId, subcategoryId, name }) => ({
        url: `/admin/categories/${categoryId}/subcategories/${subcategoryId}`,
        method: "PATCH",
        body: { name },
      }),
      invalidatesTags: ["Categories"],
    }),
    deleteSubcategory: build.mutation<void, { categoryId: string; subcategoryId: string }>({
      query: ({ categoryId, subcategoryId }) => ({
        url: `/admin/categories/${categoryId}/subcategories/${subcategoryId}`,
        method: "DELETE",
      }),
      invalidatesTags: ["Categories", "Products"],
    }),

    // ───────────── Banners ─────────────
    getBanners: build.query<Banner[], void>({ query: () => "/banners", providesTags: ["Banners"] }),
    addBanner: build.mutation<Banner, { title: string }>({
      query: (body) => ({ url: "/admin/banners", method: "POST", body }),
      invalidatesTags: ["Banners"],
    }),
    updateBanner: build.mutation<Banner, { id: string; title?: string; subtitle?: string; imageUrl?: string | null; mobileImageUrl?: string | null }>({
      query: ({ id, ...body }) => ({ url: `/admin/banners/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Banners"],
    }),
    deleteBanner: build.mutation<void, string>({
      query: (id) => ({ url: `/admin/banners/${id}`, method: "DELETE" }),
      invalidatesTags: ["Banners"],
    }),
    moveBanner: build.mutation<void, { id: string; direction: "up" | "down" }>({
      query: ({ id, direction }) => ({ url: `/admin/banners/${id}/move`, method: "POST", body: { direction } }),
      invalidatesTags: ["Banners"],
    }),

    // ───────────── Products & feedback ─────────────
    getProducts: build.query<Product[], void>({ query: () => "/products", providesTags: ["Products"] }),
    /** One page of the catalog (a home-page section, a few products by id, or a category / store). */
    getProductsPage: build.query<ProductsPage, ProductsPageArgs>({
      query: (args) => {
        const params = new URLSearchParams({ limit: String(args.limit ?? 12), offset: String(args.offset ?? 0) });
        if (args.section) params.set("section", args.section);
        if (args.ids) params.set("ids", args.ids.join(","));
        if (args.categoryId) params.set("categoryId", args.categoryId);
        if (args.storeId) params.set("storeId", args.storeId);
        return `/products?${params}`;
      },
      providesTags: ["Products"],
    }),
    /** Every product on sale, fetched a page at a time as the shopper scrolls. */
    getOnSaleProducts: build.infiniteQuery<ProductsPage, void, number>({
      infiniteQueryOptions: {
        initialPageParam: 0,
        getNextPageParam: (lastPage, _pages, lastPageParam) =>
          lastPage.items.length > 0 && lastPageParam + lastPage.items.length < lastPage.total ? lastPageParam + lastPage.items.length : undefined,
      },
      query: ({ pageParam }) => `/products?section=sale&limit=${ON_SALE_PAGE_SIZE}&offset=${pageParam}`,
      providesTags: ["Products"],
    }),
    getProduct: build.query<Product, string>({
      query: (slug) => `/products/${encodeURIComponent(slug)}`,
      providesTags: (_res, _err, slug) => [{ type: "Product", id: slug }],
    }),
    createProduct: build.mutation<Product, CreateProductInput>({
      query: (body) => ({ url: "/products", method: "POST", body }),
      invalidatesTags: ["Products", "Stores", "MyStore", "MyProducts"],
    }),
    updateProduct: build.mutation<Product, { slug: string; input: CreateProductInput }>({
      query: ({ slug, input }) => ({ url: `/products/${encodeURIComponent(slug)}`, method: "PATCH", body: input }),
      invalidatesTags: ["Products", "Product", "Stores", "MyStore", "MyProducts"],
    }),
    setProductStatus: build.mutation<Product, { slug: string; status: ProductStatus }>({
      query: ({ slug, status }) => ({ url: `/products/${encodeURIComponent(slug)}/status`, method: "PUT", body: { status } }),
      invalidatesTags: ["Products", "Product", "Stores", "MyStore", "MyProducts"],
    }),
    /** The signed-in seller's own listings, active and ended. */
    getMyProducts: build.query<Product[], void>({ query: () => "/stores/mine/products", providesTags: ["MyProducts"] }),
    getFeedback: build.query<Feedback[], string>({
      query: (productId) => `/feedback?productId=${productId}`,
      providesTags: (_res, _err, productId) => [{ type: "Feedback", id: productId }],
    }),
    submitFeedback: build.mutation<Feedback, { productId: string; rating: number; comment: string }>({
      query: (body) => ({ url: "/feedback", method: "POST", body }),
      invalidatesTags: (_res, _err, { productId }) => [{ type: "Feedback", id: productId }, "Products", "Product"],
    }),

    // ───────────── Orders ─────────────
    placeOrder: build.mutation<Order, PlaceOrderInput>({
      query: (body) => ({ url: "/orders", method: "POST", body }),
      invalidatesTags: ["Orders", "Products", "Product", "Session"],
    }),
    getOrders: build.query<Order[], void>({ query: () => "/orders", providesTags: ["Orders"] }),
    getSellerOrders: build.query<Order[], void>({ query: () => "/orders?as=seller", providesTags: ["Orders"] }),
    getOrder: build.query<Order, string>({
      query: (id) => `/orders/${encodeURIComponent(id)}`,
      providesTags: (_res, _err, id) => [{ type: "Order", id }],
    }),
    getSellerOrder: build.query<Order, string>({
      query: (id) => `/orders/${encodeURIComponent(id)}?as=seller`,
      providesTags: (_res, _err, id) => [{ type: "Order", id }],
    }),
    setShipment: build.mutation<
      { trackingNumber: string; courierName: string },
      { orderId: string; itemId: string; trackingNumber: string; courierName: string }
    >({
      query: ({ orderId, itemId, trackingNumber, courierName }) => ({
        url: `/orders/${encodeURIComponent(orderId)}/items/${itemId}`,
        method: "PATCH",
        body: { trackingNumber, courierName },
      }),
      invalidatesTags: ["Orders", "Order"],
    }),

    // ───────────── Messages ─────────────
    getConversations: build.query<Conversation[], "buyer" | "seller">({
      query: (as) => (as === "seller" ? "/conversations?as=seller" : "/conversations"),
      providesTags: ["Conversations"],
    }),
    startConversation: build.mutation<Conversation, { storeId: string } | { orderId: string }>({
      query: (body) => ({ url: "/conversations", method: "POST", body }),
      invalidatesTags: ["Conversations"],
    }),
    // The won.lk admin message center: a buyer's (or, with "seller", the store's) thread; admins see every thread.
    getSupportConversations: build.query<Conversation[], "seller" | void>({
      query: (as) => (as === "seller" ? "/support/conversations?as=seller" : "/support/conversations"),
      providesTags: ["Conversations"],
    }),
    openSupportConversation: build.mutation<Conversation, "seller" | void>({
      query: (as) => ({ url: as === "seller" ? "/support/conversations?as=seller" : "/support/conversations", method: "POST" }),
      invalidatesTags: ["Conversations"],
    }),
    /** Admin: open (or find) a buyer's or a store's thread to write to them first. */
    adminOpenThread: build.mutation<Conversation, { buyerId: string } | { storeId: string }>({
      query: (target) => ({
        url: `/support/conversations?${"buyerId" in target ? `buyerId=${target.buyerId}` : `storeId=${target.storeId}`}`,
        method: "POST",
      }),
      invalidatesTags: ["Conversations"],
    }),
    sendSupportMessage: build.mutation<Message, { conversationId: string; text: string; images?: string[]; orderId?: string }>({
      query: ({ conversationId, ...body }) => ({ url: `/support/conversations/${conversationId}/messages`, method: "POST", body }),
      invalidatesTags: ["Conversations"],
    }),
    sendMessage: build.mutation<
      Message,
      { conversationId: string; text: string; images?: string[]; productId?: string; orderId?: string }
    >({
      query: ({ conversationId, ...body }) => ({ url: `/conversations/${conversationId}/messages`, method: "POST", body }),
      // Writing to the other side also moves an open refund request on.
      invalidatesTags: ["Conversations", "Cases", "Orders", "Order"],
    }),

    // ───────────── Notifications ─────────────
    getNotifications: build.query<{ notifications: AppNotification[]; unreadCount: number }, void>({
      query: () => "/notifications",
      providesTags: ["Notifications"],
    }),
    markNotificationsRead: build.mutation<{ ok: true }, string[] | void>({
      query: (ids) => ({ url: "/notifications", method: "POST", body: ids ? { ids } : {} }),
      invalidatesTags: ["Notifications"],
    }),

    // ───────────── Wishlist ─────────────
    getWishlist: build.query<string[], void>({
      query: () => "/wishlist",
      transformResponse: (res: { productIds: string[] }) => res.productIds,
      providesTags: ["Wishlist"],
    }),
    toggleWishlistItem: build.mutation<string[], string>({
      query: (productId) => ({ url: "/wishlist", method: "POST", body: { productId } }),
      transformResponse: (res: { productIds: string[] }) => res.productIds,
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        const result = await settled(queryFulfilled);
        if (result) dispatch(api.util.upsertQueryData("getWishlist", undefined, result.data));
      },
    }),
    mergeWishlist: build.mutation<string[], string[]>({
      query: (productIds) => ({ url: "/wishlist", method: "PUT", body: { productIds } }),
      transformResponse: (res: { productIds: string[] }) => res.productIds,
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        const result = await settled(queryFulfilled);
        if (result) dispatch(api.util.upsertQueryData("getWishlist", undefined, result.data));
      },
    }),

    // ───────────── Site & admin ─────────────
    getSite: build.query<SiteConfig, void>({ query: () => "/site", providesTags: ["Site"] }),
    getAdminOrders: build.query<AdminOrdersPage, AdminOrdersArgs>({
      query: (args) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(args)) if (value !== undefined && value !== "") params.set(key, String(value));
        return `/admin/orders?${params}`;
      },
      providesTags: ["Orders", "Payments", "Cases", "Reports"],
    }),
    getAdminOrder: build.query<AdminOrderDetail, string>({
      query: (id) => `/admin/orders/${encodeURIComponent(id)}`,
      providesTags: ["Orders", "Payments", "Cases", "Reports", "Conversations", "AdminBuyers", "AdminStores"],
    }),
    getAdminBuyers: build.query<Buyer[], void>({ query: () => "/admin/buyers", providesTags: ["AdminBuyers"] }),
    setBuyerStatus: build.mutation<{ id: string; status: BuyerStatus }, { id: string; status: BuyerStatus }>({
      query: ({ id, status }) => ({ url: `/admin/buyers/${id}`, method: "PATCH", body: { status } }),
      invalidatesTags: ["AdminBuyers"],
    }),
    getAdminUsers: build.query<AdminUser[], void>({ query: () => "/admin/users", providesTags: ["AdminUsers"] }),
    createAdminUser: build.mutation<AdminUser, RegisterInput>({
      query: (body) => ({ url: "/admin/users", method: "POST", body }),
      invalidatesTags: ["AdminUsers"],
    }),
    deleteUser: build.mutation<{ id: string }, string>({
      query: (id) => ({ url: `/admin/users/${id}`, method: "DELETE" }),
      invalidatesTags: ["AdminUsers", "AdminBuyers", "AdminStores", "Payments"],
    }),
    getPayments: build.query<StorePaymentSummary[], void>({ query: () => "/admin/payments", providesTags: ["Payments"] }),
    getStorePayments: build.query<PaymentOverview, string>({
      query: (storeId) => `/admin/payments/${storeId}`,
      providesTags: ["Payments"],
    }),
    confirmTransaction: build.mutation<{ id: string; confirmed: boolean }, { id: string; storeId: string; confirmed: boolean }>({
      query: ({ id, confirmed }) => ({ url: `/admin/transactions/${id}`, method: "PATCH", body: { confirmed } }),
      invalidatesTags: ["Payments", "Balances"],
      // Show the saved status at once: the refetch (which updates the balances) only starts when no other request is pending.
      onQueryStarted: async ({ storeId }, { dispatch, queryFulfilled }) => {
        try {
          const { data } = await queryFulfilled;
          dispatch(
            api.util.updateQueryData("getStorePayments", storeId, (draft) => {
              const transaction = draft.transactions.find((t) => t.id === data.id);
              if (transaction) transaction.confirmed = data.confirmed;
            }),
          );
        } catch {
          // Not saved: the row keeps its status and the page shows the error.
        }
      },
    }),
    cancelNotReceived: build.mutation<{ id: string; cancelled: boolean }, string>({
      query: (id) => ({ url: `/admin/transactions/${id}/not-received`, method: "POST" }),
      invalidatesTags: ["Payments", "Balances"],
    }),
    payOutStore: build.mutation<{ storeId: string; amount: number }, string>({
      query: (storeId) => ({ url: "/admin/payouts", method: "POST", body: { storeId } }),
      invalidatesTags: ["Payments", "Balances"],
    }),
    getNegativeBalances: build.query<NegativeBalances, void>({ query: () => "/admin/balances", providesTags: ["Balances"] }),
    balanceAction: build.mutation<NegativeBalances, { storeId: string; action: "settled" | "limit" | "reactivate" }>({
      query: ({ storeId, action }) => ({ url: `/admin/balances/${storeId}`, method: "POST", body: { action } }),
      invalidatesTags: ["Balances", "Payments", "Products", "Stores"],
    }),
    getPurchaseReports: build.query<ReportGroup[], void>({ query: () => "/admin/reports", providesTags: ["Reports"] }),
    reviewPurchaseReport: build.mutation<{ reviewed: boolean }, { id: string; reviewed: boolean; note: string }>({
      query: ({ id, ...body }) => ({ url: `/admin/reports/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Reports"],
    }),

    // ───────────── Seller payments ─────────────
    getSellerPayments: build.query<PaymentOverview, void>({ query: () => "/seller/payments", providesTags: ["SellerPayments"] }),
    confirmPayoutReceived: build.mutation<{ amount: number; nextPayoutDate: string }, string>({
      query: (payoutId) => ({ url: `/seller/payouts/${payoutId}/received`, method: "POST" }),
      invalidatesTags: ["SellerPayments", "Payments", "Conversations", "Notifications"],
    }),

    // ───────────── Cancellations, refunds, returns ─────────────
    getCases: build.query<OrderCase[], { as?: "seller" | "admin"; kind?: CaseKind } | void>({
      query: (args) => {
        const params = new URLSearchParams();
        if (args?.as) params.set("as", args.as);
        if (args?.kind) params.set("kind", args.kind);
        return `/cases${params.size ? `?${params}` : ""}`;
      },
      providesTags: ["Cases"],
    }),
    getCase: build.query<OrderCase, string>({ query: (id) => `/cases/${encodeURIComponent(id)}`, providesTags: ["Cases"] }),
    openCase: build.mutation<{ id: string }, OpenCaseInput>({
      query: (body) => ({ url: "/cases", method: "POST", body }),
      invalidatesTags: [...CASE_CHANGES],
    }),
    caseAction: build.mutation<OrderCase & { conversationId?: string }, { id: string } & CaseActionInput>({
      query: ({ id, ...body }) => ({ url: `/cases/${encodeURIComponent(id)}/actions`, method: "POST", body }),
      invalidatesTags: [...CASE_CHANGES],
    }),
    startEnquiry: build.mutation<{ conversationId: string }, { orderId: string; itemId: string }>({
      query: ({ orderId, itemId }) => ({ url: `/orders/${encodeURIComponent(orderId)}/items/${itemId}/enquiry`, method: "POST" }),
      invalidatesTags: ["Orders", "Order", "Conversations"],
    }),
    confirmItemReceived: build.mutation<{ received: true }, { orderId: string; itemId: string }>({
      query: ({ orderId, itemId }) => ({ url: `/orders/${encodeURIComponent(orderId)}/items/${itemId}/received`, method: "POST" }),
      invalidatesTags: ["Orders", "Order"],
    }),
    reportPurchase: build.mutation<{ id: string }, { orderItemId: string; issue: string }>({
      query: (body) => ({ url: "/reports", method: "POST", body }),
      invalidatesTags: ["Orders", "Order", "Reports"],
    }),

    // ───────────── Follow & vacation ─────────────
    getFollow: build.query<FollowState, string>({
      query: (slug) => `/stores/${encodeURIComponent(slug)}/follow`,
      providesTags: (_res, _err, slug) => [{ type: "Follows", id: slug }],
    }),
    setFollow: build.mutation<FollowState, { slug: string; follow?: boolean; notify?: boolean }>({
      query: ({ slug, follow, notify }) => ({
        url: `/stores/${encodeURIComponent(slug)}/follow`,
        method: notify !== undefined ? "PATCH" : follow ? "POST" : "DELETE",
        ...(notify !== undefined ? { body: { notify } } : {}),
      }),
      invalidatesTags: ["Follows"],
    }),
    getFollowedStores: build.query<FollowedStore[], void>({ query: () => "/follows", providesTags: ["Follows"] }),
    setVacationMode: build.mutation<Store, boolean>({
      query: (vacationMode) => ({ url: "/stores/mine/vacation", method: "PATCH", body: { vacationMode } }),
      transformResponse: (res: { store: Store }) => res.store,
      invalidatesTags: ["MyStore", "Stores", "Products", "Product"],
    }),
  }),
});

export const {
  useGetSessionQuery,
  useLoginMutation,
  useRegisterMutation,
  useAdminLoginMutation,
  useLogoutMutation,
  useSaveAddressMutation,
  useGetStoresQuery,
  useGetMyStoreQuery,
  useCreateStoreMutation,
  useGetAdminStoresQuery,
  useSetStoreStatusMutation,
  useGetCategoriesQuery,
  useAddCategoryMutation,
  useRenameCategoryMutation,
  useDeleteCategoryMutation,
  useAddSubcategoryMutation,
  useRenameSubcategoryMutation,
  useDeleteSubcategoryMutation,
  useGetBannersQuery,
  useAddBannerMutation,
  useUpdateBannerMutation,
  useDeleteBannerMutation,
  useMoveBannerMutation,
  useGetProductsQuery,
  useGetProductsPageQuery,
  useGetOnSaleProductsInfiniteQuery,
  useGetProductQuery,
  useCreateProductMutation,
  useUpdateProductMutation,
  useSetProductStatusMutation,
  useGetMyProductsQuery,
  useGetNotificationsQuery,
  useMarkNotificationsReadMutation,
  useGetFeedbackQuery,
  useSubmitFeedbackMutation,
  usePlaceOrderMutation,
  useGetOrdersQuery,
  useGetSellerOrdersQuery,
  useGetOrderQuery,
  useGetSellerOrderQuery,
  useSetShipmentMutation,
  useGetConversationsQuery,
  useUpdateProfileImagesMutation,
  useUpdateStoreImagesMutation,
  useUpdateStoreCityMutation,
  useStartConversationMutation,
  useGetSupportConversationsQuery,
  useOpenSupportConversationMutation,
  useSendSupportMessageMutation,
  useAdminOpenThreadMutation,
  useSendMessageMutation,
  useGetWishlistQuery,
  useToggleWishlistItemMutation,
  useMergeWishlistMutation,
  useGetSiteQuery,
  useGetAdminOrdersQuery,
  useGetAdminOrderQuery,
  useGetAdminBuyersQuery,
  useSetBuyerStatusMutation,
  useGetAdminUsersQuery,
  useCreateAdminUserMutation,
  useDeleteUserMutation,
  useGetPaymentsQuery,
  useGetStorePaymentsQuery,
  useConfirmTransactionMutation,
  useCancelNotReceivedMutation,
  usePayOutStoreMutation,
  useGetNegativeBalancesQuery,
  useBalanceActionMutation,
  useGetPurchaseReportsQuery,
  useReviewPurchaseReportMutation,
  useGetSellerPaymentsQuery,
  useConfirmPayoutReceivedMutation,
  useGetCasesQuery,
  useGetCaseQuery,
  useOpenCaseMutation,
  useCaseActionMutation,
  useConfirmItemReceivedMutation,
  useStartEnquiryMutation,
  useReportPurchaseMutation,
  useGetFollowQuery,
  useSetFollowMutation,
  useGetFollowedStoresQuery,
  useSetVacationModeMutation,
} = api;

/** Pulls a human-readable message out of an RTK Query error (the API always replies `{ error }`). */
export function getErrorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  const data = (err as { data?: { error?: unknown } } | undefined)?.data;
  if (data && typeof data.error === "string") return data.error;
  if ((err as { status?: unknown } | undefined)?.status === "FETCH_ERROR") return "Couldn't reach the server. Check your connection and try again.";
  return fallback;
}
