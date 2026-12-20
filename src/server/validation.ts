import { z } from "zod";
import { parseDayRange } from "@/lib/shipping";
import { CANCEL_REASONS, RETURN_REASONS, RETURN_REQUIREMENTS } from "@/lib/cases";
import { isOwnCloudinaryUrl } from "./cloudinary";
import { hasContent, sanitizeDescription } from "./html";

const text = (max = 200) => z.string().trim().max(max);
const required = (label: string, max = 200) => z.string().trim().min(1, `${label} is required.`).max(max);

/** A phone number as people write it: 9 to 15 digits, with an optional leading + and spaces, dots, dashes or brackets. */
const isPhone = (value: string) => /^\+?\d{9,15}$/.test(value.replace(/[\s().-]/g, ""));
const phone = (label: string) => required(label, 30).refine(isPhone, `${label} must be a valid phone number, e.g. 0771234567.`);
const optionalPhone = (label: string) =>
  text(30).refine((value) => value === "" || isPhone(value), `${label} must be a valid phone number, e.g. 0771234567.`);

/** Banner images are either hosted (https) or embedded by the admin page as a base64 picture; nothing else is an image. */
function isBannerImage(value: string): boolean {
  const embedded = /^data:image\/(?:png|jpeg|webp|gif|avif);base64,/.exec(value);
  if (embedded) return value.length > embedded[0].length && !/[^A-Za-z0-9+/=]/.test(value.slice(embedded[0].length));
  return /^https:\/\/[^\s"'()<>\\]+$/.test(value) && URL.canParse(value);
}
const bannerImage = z.string().max(4_000_000).refine(isBannerImage, "Choose an image file (or an https image address).");

const imageUrl = z
  .string()
  .max(500)
  .refine(isOwnCloudinaryUrl, "Images must be uploaded through the site.");

/**
 * Listing photos: any https URL here; the routes then require each one to be hosted in our Cloudinary account or to
 * already belong to the listing being edited (see assertListingImages), so old photos never block an edit.
 */
const listingImageUrl = z.string().max(500).regex(/^https:\/\//, "Images must be uploaded through the site.");

export const paymentMethodSchema = z.enum(["cod", "bank_transfer"]);

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Please enter your full name.").max(100),
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters long.")
    .max(40)
    .regex(/^[a-zA-Z0-9_.-]+$/, "Use letters, numbers, dots, underscores or hyphens only."),
  email: z.string().trim().toLowerCase().email("Please enter a valid email address.").max(200),
  password: z.string().min(6, "Password must be at least 6 characters long.").max(200),
});

export const createAdminSchema = registerSchema;

export const loginSchema = z.object({
  identifier: required("Username or email", 200),
  password: z.string().min(1, "Enter your password.").max(200),
});

export const addressSchema = z.object({
  fullName: required("Full name", 120),
  street: required("Street address", 200),
  city: required("City", 100),
  province: required("Province", 100),
  phone1: phone("Phone number"),
  phone2: optionalPhone("Phone number 2").default(""),
  zipCode: required("Zip code", 20),
  email: z.union([z.literal(""), z.string().trim().email().max(200)]).optional(),
});

const bankSchema = z.object({
  name: required("Bank account name", 120),
  accountNumber: required("Bank account number", 50),
  bankName: required("Bank name", 100),
  branch: required("Branch", 100),
  contactNumber: phone("Bank contact number"),
});

export const createStoreSchema = z.object({
  businessName: required("Business name", 120),
  fullName: required("Full name", 120),
  address: required("Business address", 300),
  city: required("City", 100),
  telephone: phone("Business telephone"),
  email: z.string().trim().email("Enter a valid business email.").max(200),
  aboutStore: required("About your store", 2000),
  bankDetails: bankSchema,
  bankDetailsOptional: bankSchema.optional(),
  profileImage: imageUrl.nullish(),
  coverImage: imageUrl.nullish(),
});

export const storeStatusSchema = z.object({ status: z.enum(["active", "rejected", "limited", "under_review"]) });
export const buyerStatusSchema = z.object({ status: z.enum(["active", "limited"]) });

export const nameSchema = z.object({ name: required("Name", 100) });
export const categoryUpdateSchema = z
  .object({ name: required("Name", 100).optional(), imageUrl: imageUrl.nullable().optional() })
  .refine((v) => v.name !== undefined || v.imageUrl !== undefined, "Nothing to update.");

export const bannerCreateSchema = z.object({ title: required("Title", 150) });
export const bannerUpdateSchema = z.object({
  title: text(150).optional(),
  subtitle: text(300).optional(),
  imageUrl: bannerImage.nullable().optional(),
  /** The image phones show instead (null clears it, so phones fall back to `imageUrl`). */
  mobileImageUrl: bannerImage.nullable().optional(),
});
export const bannerMoveSchema = z.object({ direction: z.enum(["up", "down"]) });

export const uploadSignSchema = z.object({
  kind: z.enum(["avatar", "cover", "store-avatar", "store-cover", "product", "message", "category", "case"]),
});
export const profileImagesSchema = z.object({
  avatarUrl: imageUrl.nullable().optional(),
  coverUrl: imageUrl.nullable().optional(),
});
export const storeUpdateSchema = z.object({
  profileImage: imageUrl.nullable().optional(),
  coverImage: imageUrl.nullable().optional(),
  city: required("City", 100).optional(),
});

/** Handling / delivery time is typed as text, but it must state the number of days: it is stored as whole numbers and drives deadlines and estimates. */
const dayRange = (label: string) =>
  required(label, 100).refine((value) => parseDayRange(value) !== null, `${label} must include the number of days, e.g. "2-3 days".`);

/** The smallest price a listing can have: prices are stored with two decimals, so anything lower would be free. */
const MIN_PRICE = 0.01;
const PRICE_MESSAGE = "Price must be more than 0.";

export const createProductSchema = z.object({
  title: required("Product title", 100),
  categoryId: z.string().uuid("Select a category.").nullish(),
  subcategoryId: z.string().uuid().nullish(),
  /** Ignored (so it may be 0) when the listing has variations, which carry their own prices. */
  price: z.number().min(0, "Price can't be negative.").max(100_000_000),
  quantity: z.number().int().min(0).max(1_000_000),
  brand: required("Brand name", 100),
  condition: required("Condition", 100),
  size: text(100).optional(),
  color: text(100).optional(),
  packageInclude: text(300).optional(),
  customSpecs: z.array(z.object({ label: text(100), value: text(300) })).max(30).default([]),
  /** Rich text from the seller, shown as HTML on the product page: only harmless formatting is ever stored. */
  description: required("Description", 100_000).transform(sanitizeDescription).refine(hasContent, "Description is required."),
  handlingTime: dayRange("Handling time"),
  deliveryTime: dayRange("Delivery time"),
  freeDelivery: z.boolean().default(false),
  deliveryFee: z.number().min(0).max(1_000_000).default(0),
  extraDeliveryFee: z.number().min(0).max(1_000_000).default(0),
  returnsAccepted: z.literal(true, "Please accept the return policy to list your product."),
  paymentMethods: z.array(paymentMethodSchema).min(1, "Select at least one payment method."),
  location: required("Store location", 200),
  images: z.array(listingImageUrl).max(13).default([]),
  /** The original price, shown crossed out while the listing is on sale. */
  compareAtPrice: z.number().positive().max(100_000_000).nullish(),
  /** When the sale ends (ISO 8601). Leave empty for a sale with no end date. */
  saleEndsAt: z.string().datetime({ offset: true }).nullish(),
  variations: z
    .object({
      attributes: z.array(z.object({ name: text(60), options: z.array(text(60)).max(50) })).max(5),
      // Older listings stored a single URL per option; accept both and always keep a list.
      images: z.record(z.string(), z.union([listingImageUrl, z.array(listingImageUrl).max(8)]).transform((v) => (Array.isArray(v) ? v : [v]))),
      combinations: z
        .array(
          z.object({
            id: z.string().max(100),
            values: z.record(z.string(), z.string()),
            quantity: z.number().int().min(0),
            price: z.number().min(MIN_PRICE, PRICE_MESSAGE).max(100_000_000),
            /** This variation's original price while it is on sale (shown crossed out next to `price`). */
            compareAtPrice: z.number().positive().max(100_000_000).nullish(),
          }),
        )
        .max(500),
    })
    .nullish(),
}).superRefine((value, ctx) => {
  const combos = value.variations?.combinations ?? [];
  let onSale = false;
  if (combos.length === 0 && value.price < MIN_PRICE) ctx.addIssue({ code: "custom", path: ["price"], message: PRICE_MESSAGE });
  if (combos.length > 0) {
    combos.forEach((c, i) => {
      if (c.compareAtPrice == null) return;
      onSale = true;
      if (c.compareAtPrice <= c.price) {
        ctx.addIssue({
          code: "custom",
          path: ["variations", "combinations", i, "compareAtPrice"],
          message: "The original price must be higher than the selling price.",
        });
      }
    });
  } else if (value.compareAtPrice != null) {
    onSale = true;
    if (value.compareAtPrice <= value.price) {
      ctx.addIssue({ code: "custom", path: ["compareAtPrice"], message: "The original price must be higher than the selling price." });
    }
  }
  if (onSale && value.saleEndsAt && new Date(value.saleEndsAt).getTime() <= Date.now()) {
    ctx.addIssue({ code: "custom", path: ["saleEndsAt"], message: "The sale end date must be in the future." });
  }
});

export const productStatusSchema = z.object({ status: z.enum(["active", "ended"]) });

export const placeOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        /** Required for listings that have variations. */
        variationId: z.string().max(100).optional(),
        quantity: z.number().int().min(1).max(100),
      }),
    )
    .min(1, "Your cart is empty.")
    .max(100),
  paymentMethod: paymentMethodSchema,
  billing: addressSchema,
  orderNote: text(1000).optional(),
  saveAddress: z.boolean().default(false),
});

export const trackingSchema = z.object({
  trackingNumber: required("Tracking number", 100),
  courierName: required("Courier company name", 100),
});

export const feedbackSchema = z.object({
  productId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  comment: text(2000).default(""),
});

/** A buyer starts a chat with a store (`storeId`); a seller starts one with the buyer of an order (`orderId`). */
export const startConversationSchema = z
  .object({ storeId: z.string().uuid().optional(), orderId: z.string().max(40).optional() })
  .refine((v) => Boolean(v.storeId) !== Boolean(v.orderId), { message: "Choose a store or an order to message about." });
export const messageSchema = z
  .object({
    text: text(4000).default(""),
    images: z.array(imageUrl).max(10).default([]),
    productId: z.string().uuid().optional(),
    orderId: z.string().max(40).optional(),
  })
  .refine((m) => m.text.length > 0 || m.images.length > 0, { message: "Write a message or attach a photo." });

export const notificationsReadSchema = z.object({ ids: z.array(z.string().uuid()).max(200).optional() });

export const wishlistSchema = z.object({ productId: z.string().uuid() });
export const wishlistMergeSchema = z.object({ productIds: z.array(z.string().uuid()).max(500) });

export const transactionConfirmSchema = z.object({ confirmed: z.boolean() });
export const payoutSchema = z.object({ storeId: z.string().uuid() });

// ───────────────────────── Cancellations, refunds, returns ─────────────────────────
const orderItemId = z.string().uuid("Choose the item.");
const otherReason = (r: { reason: string; reasonOther: string }) => r.reason !== "Other" || r.reasonOther.length > 0;
const OTHER_MESSAGE = { message: "Please describe your reason.", path: ["reasonOther"] };

export const openCaseSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("cancel"),
      orderItemId,
      reason: z.enum(CANCEL_REASONS, { message: "Choose a reason for cancelling." }),
      reasonOther: text(1000).default(""),
      refundMethod: z.literal("bank_transfer", { message: "Choose how you want to be refunded." }),
    })
    .refine(otherReason, OTHER_MESSAGE),
  z.object({
    kind: z.literal("refund"),
    orderItemId,
    details: required("Explain the issue", 4000),
    images: z.array(imageUrl).max(5, "Add up to 5 photos.").default([]),
  }),
  z
    .object({
      kind: z.literal("return"),
      orderItemId,
      reason: z.enum(RETURN_REASONS, { message: "Choose a reason for the return." }),
      reasonOther: text(1000).default(""),
      details: required("Explain the issue", 4000),
      images: z.array(imageUrl).min(1, "Add at least one photo as evidence.").max(5, "Add up to 5 photos."),
      buyerRequirement: z.enum(Object.keys(RETURN_REQUIREMENTS) as [keyof typeof RETURN_REQUIREMENTS], {
        message: "Choose what you need.",
      }),
    })
    .refine(otherReason, OTHER_MESSAGE),
]);

export const refundBankDetailsSchema = z.object({
  accountHolder: required("Account holder name", 120),
  accountNumber: required("Account number", 40),
  bankName: required("Bank name", 120),
  branchName: required("Branch name", 120),
  telephone: phone("Telephone number"),
});

const shipmentFields = { trackingNumber: required("Tracking number", 100), courierName: required("Courier company name", 100) };

export const caseActionSchema = z.discriminatedUnion("action", [
  // seller (and admin "approve" once the seller missed the deadline)
  z.object({ action: z.literal("accept") }),
  z.object({ action: z.literal("decline_shipped"), ...shipmentFields }),
  z.object({ action: z.literal("decline_message") }),
  z.object({ action: z.literal("message_buyer") }),
  z.object({ action: z.literal("rearrange") }),
  z.object({ action: z.literal("rearranged"), ...shipmentFields }),
  // buyer
  z.object({ action: z.literal("continue") }),
  z.object({ action: z.literal("received") }),
  z.object({
    action: z.literal("return_shipment"),
    ...shipmentFields,
    returnCost: z.number({ message: "Enter the package return cost." }).min(0).max(1_000_000),
  }),
  z.object({ action: z.literal("bank_details"), bankDetails: refundBankDetailsSchema }),
  z.object({ action: z.literal("cancel_request") }),
  // admin
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("refund_issued") }),
  z.object({ action: z.literal("payment_not_received") }),
  z.object({ action: z.literal("reject"), reason: required("Reason", 1000) }),
]);
export type CaseActionInput = z.infer<typeof caseActionSchema>;

export const purchaseReportSchema = z.object({ orderItemId, issue: required("Write the issue", 4000) });
export const reviewReportSchema = z.object({ reviewed: z.boolean(), note: text(2000) });
export const followSchema = z.object({ notify: z.boolean() });
export const vacationSchema = z.object({ vacationMode: z.boolean() });
export const balanceActionSchema = z.object({ action: z.enum(["settled", "limit", "reactivate"]) });

const day = (label: string) => z.iso.date(`${label} must be a date.`).refine((d) => d >= "0001-01-01", `${label} must be a date.`);
export const adminOrdersQuerySchema = z
  .object({
    q: text(100).optional(),
    from: day("The start date").optional(),
    to: day("The end date").optional(),
    buyerId: z.string().uuid().optional(),
    storeId: z.string().uuid().optional(),
    status: z.enum(["processing", "shipped", "delivered", "cancelled"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).max(10_000_000).default(0),
  })
  .refine((f) => !f.from || !f.to || f.from <= f.to, "The start date must not be after the end date.");

export const siteSchema = z.object({
  siteContact: z.object({ email: text(200), phone: text(50), whatsapp: text(50) }),
  adminBankAccounts: z
    .array(
      z.object({
        label: required("Label", 60),
        bankName: required("Bank name", 100),
        accountName: required("Account name", 100),
        accountNumber: required("Account number", 50),
        branch: required("Branch", 100),
      }),
    )
    .max(10),
});

export function slugify(value: string, fallback: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || fallback;
}
