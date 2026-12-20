import sanitizeHtml from "sanitize-html";

/**
 * What a listing description may contain: the formatting the editor produces, plus what sellers commonly paste (headings,
 * code, tables). Everything else - scripts, event handlers, styles, frames, forms, javascript: links - is dropped.
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p", "br", "hr", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6",
    "strong", "b", "em", "i", "u", "s", "del", "sub", "sup", "code", "pre", "blockquote",
    "ul", "ol", "li", "a", "img",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  ],
  allowedAttributes: {
    a: ["href", "target", "rel"],
    img: ["src", "alt", "width", "height"],
    ol: ["start"],
    th: ["colspan", "rowspan"],
    td: ["colspan", "rowspan"],
  },
  allowedSchemes: ["https", "http", "mailto", "tel"],
  allowedSchemesByTag: { img: ["https"] },
  allowProtocolRelative: false,
  transformTags: {
    // Links leave the site in a new tab, without passing on search ranking or access to our page.
    a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow" }),
  },
  // An image without a full web address is just a broken icon.
  exclusiveFilter: (frame) => frame.tag === "img" && !/^https:\/\//i.test(frame.attribs.src ?? ""),
};

/** Seller-written HTML, made safe to show to other people. */
export const sanitizeDescription = (html: string): string => sanitizeHtml(html, OPTIONS).trim();

/** Whether the HTML shows anything at all (text or a picture), as opposed to only empty tags. */
export const hasContent = (html: string): boolean =>
  /<img\s/.test(html) || html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim().length > 0;
