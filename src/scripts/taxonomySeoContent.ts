/**
 * SEO content for the saree categories (title, description, alt text), applied
 * by applyTaxonomySeo.ts to categories whose slug matches. Descriptions
 * start at <h2>: the page renders its own <h1>.
 *
 * Create the categories in the admin first (slugs below), then run
 * applyTaxonomySeo.ts. Slugs that do not exist only produce a warning.
 */
export interface TaxonomyContent {
  kind: "brand" | "category";
  slug: string;
  reason: string;
  metaTitle?: string;
  metaDescription?: string;
  description?: string;
  imageAlt?: string;
}

const link = (href: string, text: string) => `<a href="${href}">${text}</a>`;
const p = (...lines: string[]) => `<p>${lines.join(" ")}</p>`;
const h2 = (text: string) => `<h2>${text}</h2>`;
const ul = (...items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;

const CARE =
  "Each product page lists the fabric and care instructions. Colours can look slightly different on different screens.";

const CATEGORIES: TaxonomyContent[] = [
  {
    kind: "category",
    slug: "jamdani",
    reason: "Saree category SEO content",
    metaTitle: "Dhakai Jamdani Saree Price in Bangladesh | Bongoboti",
    metaDescription:
      "Shop authentic Dhakai Jamdani sarees online in Bangladesh. Fine muslin with woven motifs for weddings, Eid and elegant daily wear, delivered nationwide.",
    imageAlt: "Dhakai Jamdani saree",
    description: [
      h2("Dhakai Jamdani Sarees in Bangladesh"),
      p(
        "Dhakai Jamdani is a hand-woven muslin saree from the Dhaka region, known for motifs woven directly into the fabric.",
        "It is light, graceful and loved for weddings, festivals and elegant daily wear.",
      ),
      h2("Choosing a Jamdani"),
      ul(
        "<strong>Weddings:</strong> richer colours with dense motifs and zari accents.",
        "<strong>Eid and festivals:</strong> deep festive shades with a contrasting border.",
        "<strong>Daily wear:</strong> lighter, plainer-ground Jamdani in soft colours.",
      ),
      p(CARE, `Also explore ${link("/category/tangail", "Tangail")} and ${link("/category/benarasi", "Benarasi")} sarees.`),
    ].join(""),
  },
  {
    kind: "category",
    slug: "tangail",
    reason: "Saree category SEO content",
    metaTitle: "Tangail Saree Price in Bangladesh | Bongoboti",
    metaDescription:
      "Buy Tangail sarees online in Bangladesh. Soft handloom cotton and silk with bold borders for daily wear, Puja and Eid, with delivery across the country.",
    imageAlt: "Tangail saree",
    description: [
      h2("Tangail Sarees in Bangladesh"),
      p(
        "Tangail sarees are handloom sarees from the Tangail district, known for soft fabrics, bright colours and decorative borders.",
        "They suit everyday wear as well as festivals such as Puja and Eid.",
      ),
      h2("Choosing a Tangail saree"),
      ul(
        "<strong>Daily wear:</strong> soft cotton in a muted colour.",
        "<strong>Festivals:</strong> cotton-silk or silk in festive shades with a woven border.",
      ),
      p(CARE, `Also explore ${link("/category/jamdani", "Dhakai Jamdani")} sarees.`),
    ].join(""),
  },
  {
    kind: "category",
    slug: "benarasi",
    reason: "Saree category SEO content",
    metaTitle: "Benarasi Saree Price in Bangladesh | Bongoboti",
    metaDescription:
      "Shop Benarasi sarees online in Bangladesh. Rich silk with zari brocade work for weddings and receptions, delivered across Bangladesh from Bongoboti.",
    imageAlt: "Benarasi saree",
    description: [
      h2("Benarasi Sarees in Bangladesh"),
      p(
        "Benarasi sarees follow the weaving tradition of Varanasi, with rich silk and zari brocade patterns.",
        "They are a classic choice for brides and wedding guests.",
      ),
      h2("Choosing a Benarasi saree"),
      ul(
        "<strong>Weddings:</strong> deep colours with full zari work and a heavy pallu.",
        "<strong>Parties:</strong> lighter silk blends or georgette versions.",
      ),
      p(CARE, `Also explore ${link("/category/katan", "katan")} and ${link("/category/silk", "silk")} sarees.`),
    ].join(""),
  },
  {
    kind: "category",
    slug: "katan",
    reason: "Saree category SEO content",
    metaTitle: "Katan Saree Price in Bangladesh | Bongoboti",
    metaDescription:
      "Buy katan silk sarees online in Bangladesh. Firm, lustrous silk with a lasting drape for weddings and formal occasions, delivered nationwide.",
    imageAlt: "Katan saree",
  },
  {
    kind: "category",
    slug: "silk",
    reason: "Saree category SEO content",
    metaTitle: "Silk Saree Price in Bangladesh | Bongoboti",
    metaDescription:
      "Shop silk sarees online in Bangladesh. Smooth, lustrous silk for weddings, Eid, Puja and parties, with delivery across Bangladesh from Bongoboti.",
    imageAlt: "Silk saree",
  },
  {
    kind: "category",
    slug: "cotton",
    reason: "Saree category SEO content",
    metaTitle: "Cotton Saree Price in Bangladesh | Bongoboti",
    metaDescription:
      "Buy soft, breathable cotton sarees online in Bangladesh for daily wear, office and summer events, with Cash on Delivery across the country.",
    imageAlt: "Cotton saree",
  },
];

export const TAXONOMY_CONTENT: TaxonomyContent[] = [...CATEGORIES];

// Guard against shipping a title or description that search results cut off.
for (const entry of TAXONOMY_CONTENT) {
  if (entry.metaTitle && entry.metaTitle.length > 60) {
    throw new Error(`${entry.slug}: meta title is ${entry.metaTitle.length} chars (max 60)`);
  }
  if (entry.metaDescription && (entry.metaDescription.length > 160 || entry.metaDescription.length < 100)) {
    throw new Error(`${entry.slug}: meta description is ${entry.metaDescription.length} chars (100–160)`);
  }
}
