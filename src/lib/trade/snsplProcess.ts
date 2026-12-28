/**
 * SNSPL order lifecycle: 8 stages from offer to cash, every step with who does it,
 * what goes in and out, the rules, and what is still open. Built from the 12 Dec 2026
 * walkthrough (Waldo, Global Praise, UK pet-food buyer), the whiteboards, and the PO and
 * master-data workbooks. Shown on /docs; the order journey (orderJourney.ts) links to it.
 */

export type BuyerLensId = "all" | "waldo" | "gp" | "uk" | "lp" | "pr";
/** all = every buyer; if = only when its condition holds; gate = exit gate; confirm = to confirm with SNSPL. */
export type StepKind = "all" | "if" | "gate" | "confirm";
/** M = must, S = should, L = later. */
export type StepPriority = "M" | "S" | "L";
/** How much of the step the app does today. */
export type StepAppState = "built" | "partly" | "none";

export interface BuyerLens {
  id: BuyerLensId;
  label: string;
  note: string;
}

export interface ProcessStepDef {
  id: string;
  t: string;
  s?: string;
  kind: StepKind;
  p: StepPriority;
  app: StepAppState;
  appnote?: string;
  who?: string;
  in?: string;
  out?: string;
  docs?: string[];
  fields?: string[];
  rules?: string[];
  ex?: [string, string][];
  req?: string;
  q?: string;
  tbc?: boolean;
  only?: BuyerLensId[];
}

export interface ProcessStageDef {
  id: number;
  name: string;
  one: string;
  dept: string;
  gate: string;
  appBone: string;
  steps: ProcessStepDef[];
}

export interface ProcessDocDef {
  id: string;
  st: number;
  from: string;
  to: string;
  what: string;
  key?: string[];
  next?: string;
}

export interface OpenQuestion {
  q: string;
  stage: number;
  who: string;
}

export const BUYER_LENSES: BuyerLens[] = [
  {
    "id": "all",
    "label": "Every buyer",
    "note": "Showing the whole map. Amber steps only happen when their IF holds."
  },
  {
    "id": "waldo",
    "label": "Waldo",
    "note": "Waldo — US retailer per the walkthrough; master data lists “Waldos Dolar Mart de Mexico” (to confirm). SNSPL is the buying agent: PO is in the vendor’s name. 130 POs in the workbook."
  },
  {
    "id": "gp",
    "label": "Global Praise",
    "note": "Global Praise — trading company selling into Waldo; SNSPL trades. Buyer pays Global Praise, factory is a separate leg. 472 POs sit on the trader book."
  },
  {
    "id": "uk",
    "label": "UK pet-food buyer",
    "note": "UK pet-food buyer — dog treats, commission, compliance-heavy. Buyer name not yet in the data (to confirm)."
  },
  {
    "id": "lp",
    "label": "Loving Pets",
    "note": "Loving Pets — factory-direct (46 of 54 POs on the agency book; Swastik, Allana). Not covered in the walkthrough, so every conditional step shows as “unknown”."
  },
  {
    "id": "pr",
    "label": "PetRageous",
    "note": "PetRageous — mixed book (25 agency, 45 trader POs). Not covered in the walkthrough, so every conditional step shows as “unknown”."
  }
];

export const SNSPL_STAGES: ProcessStageDef[] = [
  {
    "id": 1,
    "name": "Offer & negotiation",
    "one": "From first enquiry to an accepted offer sheet",
    "dept": "Merchandising",
    "gate": "Offer accepted; factory price saved to product and vendor masters",
    "appBone": "Before the order — only kept as mail context today",
    "steps": [
      {
        "id": "1.1",
        "t": "Keep a running list of items under negotiation, per buyer",
        "s": "The product directory for each buyer, before any PO exists.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "Product master (3,073 SKUs) and catalogue crosswalk (4,358 rows) exist; there is no “under negotiation” status or per-buyer working list.",
        "who": "Merchandising",
        "in": "Buyer enquiries (mail, WhatsApp)",
        "out": "Per-buyer list of items with photos and status",
        "fields": [
          "Buyer",
          "Item / SKU",
          "Photos",
          "Target price",
          "Status: enquiry → offered → shortlisted → accepted"
        ],
        "req": "Each buyer has a working item list; an item moves through enquiry → offered → shortlisted → accepted."
      },
      {
        "id": "1.2",
        "t": "Trading model: SNSPL picks factories and builds the offer sheet",
        "s": "Price = factory quote + X% margin, in an Excel offer sheet.",
        "kind": "if",
        "p": "M",
        "app": "none",
        "appnote": "No offer-sheet capture. Margin floor rule exists (POL-FIN-001, 8%) but is checked only on finished orders.",
        "who": "Merchandising",
        "in": "Factory quotes",
        "out": "Offer sheet (Excel) with SNSPL price",
        "docs": [
          "Offer sheet"
        ],
        "fields": [
          "Item",
          "Factory quote",
          "Margin %",
          "Offered price",
          "Factory chosen"
        ],
        "rules": [
          "POL-FIN-001: margin at least 8%"
        ],
        "ex": [
          [
            "SLIED NO-2 — Global Praise plastic quotes, 04.05.2026",
            "the first sheet sent to the buyer"
          ]
        ],
        "req": "Offer price is built from a stored factory quote plus a margin, and the margin is checked against the floor before the sheet leaves.",
        "only": [
          "gp"
        ]
      },
      {
        "id": "1.3",
        "t": "Send item details and photos to the buyer",
        "s": "By email; some buyers still use WhatsApp.",
        "kind": "all",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Item list",
        "out": "Buyer has details and photos",
        "req": "Anything sent over WhatsApp is logged or re-sent by email so the record is complete.",
        "q": "Which buyers work on WhatsApp, and how do we capture it? (1,134 order mails already say “as discussed” / call / WhatsApp.)"
      },
      {
        "id": "1.4",
        "t": "Buyer shortlists; SNSPL takes the factory quotation",
        "s": "Buyer narrows down; SNSPL asks the chosen factories for firm prices.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "Quote reading exists in the sourcing phase; the shortlist state is not stored.",
        "who": "Merchandising",
        "in": "Buyer shortlist",
        "out": "Factory quotation per shortlisted item",
        "docs": [
          "Factory quotation"
        ],
        "fields": [
          "Shortlisted items",
          "Factory",
          "Unit price",
          "MOQ",
          "Lead time"
        ],
        "ex": [
          [
            "SLIED NO-4 — Selected items as on 26.05.2026",
            "the shortlist step in a real file"
          ]
        ],
        "req": "Shortlisted items link to the factory quote that priced them."
      },
      {
        "id": "1.5",
        "t": "Send the formal offer sheet to the buyer — always by email",
        "s": "This is the start of the record for the order.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "appnote": "Not captured as a document type; the first stage of the order is the PO.",
        "who": "Merchandising",
        "in": "Quotation, margin",
        "out": "Offer sheet with a version history",
        "docs": [
          "Offer sheet"
        ],
        "fields": [
          "Offer sheet no.",
          "Date",
          "Buyer",
          "Items and prices",
          "Validity"
        ],
        "ex": [
          [
            "SLIED NO-3 — buyer’s comments on the same sheet",
            "version 2, returned by the buyer"
          ]
        ],
        "req": "The offer sheet is the first document on the order record; later versions and the buyer’s comments hang off it."
      },
      {
        "id": "1.6",
        "t": "Buyer pre-selects items and quantities (no offer round)",
        "s": "The buyer sends the item list and quantities directly.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Buyer’s item list and quantities",
        "out": "Order-ready list",
        "req": "An order can start from the buyer’s list without an offer sheet.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "1.7",
        "t": "The buyer’s quotation request is the formal start",
        "s": "The first record is a quotation request, before any PO exists.",
        "kind": "all",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Buyer quotation request (mail, WhatsApp)",
        "out": "Quotation sent; items added to the negotiation list (1.1)",
        "fields": [
          "Buyer",
          "Items asked for",
          "Date asked",
          "Quotation sent"
        ],
        "req": "A quotation request creates the first record for the order, and the negotiation list in 1.1 hangs off it."
      },
      {
        "id": "1.G",
        "t": "Exit gate — offer accepted; factory price saved to product and vendor masters",
        "s": "Nothing moves to samples or PO until this is true.",
        "kind": "gate",
        "p": "M",
        "app": "partly",
        "appnote": "Vendor–product map has 571 rows and price history 4,822 rows, built from mail — not saved at a gate.",
        "who": "Merchandising",
        "in": "Accepted offer",
        "out": "Price saved to masters",
        "fields": [
          "Accepted price",
          "Vendor item code",
          "Incoterm",
          "Date accepted"
        ],
        "req": "Accepting an offer writes the price to the vendor–product and buyer–product maps."
      }
    ]
  },
  {
    "id": 2,
    "name": "Samples & product approvals",
    "one": "Samples, lab certificates and label rules before the order",
    "dept": "Merchandising",
    "gate": "Every approval is in email, not WhatsApp",
    "appBone": "Before the order",
    "steps": [
      {
        "id": "2.1",
        "t": "Samples: factory sends, buyer checks and approves",
        "s": "For new items, after the shortlist.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Shortlisted item",
        "out": "Sample approval from buyer (email)",
        "docs": [
          "Sample approval mail"
        ],
        "fields": [
          "Item",
          "Sample sent date",
          "Courier / AWB",
          "Approved?",
          "Approval mail"
        ],
        "req": "Each sample has a sent date, a tracking no. and an approval linked to the buyer’s email.",
        "q": "Waldo: samples “when asked” — what triggers a request?",
        "only": [
          "gp",
          "waldo"
        ]
      },
      {
        "id": "2.2",
        "t": "Food / ingredients: certificate of analysis from a third-party lab",
        "s": "Needed before the PI or PO.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Product recipe, lab test",
        "out": "CoA on file before PI/PO",
        "docs": [
          "Certificate of Analysis (CoA)"
        ],
        "fields": [
          "Product",
          "Lab",
          "CoA no.",
          "Date",
          "Valid for batch"
        ],
        "req": "A food order cannot reach PI stage without a CoA on file.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "2.3",
        "t": "Destination label rules: UK vs EU label content",
        "s": "EU needs a label mock-up approved; meat products cannot go to the EU from the UK.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Destination country",
        "out": "Approved label mock-up",
        "docs": [
          "Label mock-up"
        ],
        "fields": [
          "Destination",
          "Label version",
          "Approval date"
        ],
        "req": "The destination decides which label rules apply; meat to the EU is blocked.",
        "q": "Is the UK buyer also buying for the EU? What is its legal name?",
        "only": [
          "uk"
        ]
      },
      {
        "id": "2.4",
        "t": "EU / UK pet food: mockup approved first; UK meat cannot go into the EU",
        "s": "Mockup approval comes before master product approval; only vegetarian product goes to the EU.",
        "kind": "if",
        "p": "M",
        "app": "none",
        "who": "Merchandising and QA",
        "in": "Label mockup; ingredient list",
        "out": "Approved mockup, then approved master product",
        "fields": [
          "Destination (UK or EU)",
          "Contains meat?",
          "Mockup approved",
          "Master product approved"
        ],
        "rules": [
          "Meat products from the UK are not allowed into the EU; only vegetarian"
        ],
        "req": "The system blocks master product approval until the mockup is approved, and flags a meat item bound for the EU.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "2.G",
        "t": "Exit gate — every approval is on email, not WhatsApp",
        "s": "Approvals are evidence; WhatsApp is not.",
        "kind": "gate",
        "p": "M",
        "app": "none",
        "who": "Merchandising",
        "in": "Approvals",
        "out": "Approval pack on the order",
        "req": "The order shows which approvals are present and blocks PO release until the needed ones are."
      }
    ]
  },
  {
    "id": 3,
    "name": "Order: buyer PO, PI, vendor PO",
    "one": "The paper chain that creates the order",
    "dept": "Merchandising",
    "gate": "PO checked against the offer; tracker ID set (PO no. → PI no. → invoice no.)",
    "appBone": "Stage 1 of 5 in the app: PO and PI (7-day standard)",
    "steps": [
      {
        "id": "3.1",
        "t": "SNSPL plans containers by destination (CBM), buyer releases POs to the plan",
        "s": "Big accounts send a quantity sheet; SNSPL plans, then the buyer releases POs.",
        "kind": "if",
        "p": "M",
        "app": "partly",
        "appnote": "Container checks and CBM sheets are read from mail; there is no planning screen.",
        "who": "Merchandising",
        "in": "Buyer quantity sheet",
        "out": "Container plan per destination",
        "docs": [
          "CBM sheet"
        ],
        "fields": [
          "Destination",
          "Item",
          "Qty",
          "CBM per item",
          "Container fill %"
        ],
        "ex": [
          [
            "CBM SHEET — TOYS FINAL QTY — YK",
            "a real CBM planning file"
          ]
        ],
        "req": "A CBM plan per destination shows fill % and what is left over.",
        "only": [
          "waldo",
          "uk"
        ]
      },
      {
        "id": "3.2",
        "t": "Several destinations: one container per destination",
        "s": "Fill each with different items from different vendors — never one item split across vendors.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Quantity sheet per destination",
        "out": "Items assigned to vendors without splitting",
        "req": "The plan rejects an item split across two vendors.",
        "only": [
          "waldo"
        ]
      },
      {
        "id": "3.3",
        "t": "Buyer PO arrives by email",
        "s": "Waldo: an XML plus a zip of several POs with UPCs. Other buyers: PDF or Excel.",
        "kind": "all",
        "p": "M",
        "app": "built",
        "appnote": "PO Master: 889 orders, 567 formal POs, 2,136 lines, 93.8% of lines mapped to a SKU.",
        "who": "Merchandising",
        "in": "Buyer PO (PDF / XML / Excel / scan)",
        "out": "PO record with lines",
        "docs": [
          "Buyer PO"
        ],
        "fields": [
          "Buyer PO no.",
          "PO date",
          "Buyer",
          "Vendor named",
          "Lines: item code, UPC, qty, price",
          "Ship-to / port",
          "Payment terms",
          "Incoterm"
        ],
        "rules": [
          "Scanned POs need OCR before lines can be read"
        ],
        "ex": [
          [
            "Waldo PO vendors in the data",
            "Global Praise 57 · Ruparel Foods 17 · Nirmal Polyplast 7"
          ],
          [
            "Open in PO Master",
            "310 orders have no readable PO document yet"
          ]
        ],
        "req": "Every incoming PO becomes a PO record automatically; unreadable ones are queued, not lost.",
        "q": "Scanned Waldo / Ruparel POs have no text — OCR is needed before goods lines can enter the catalogue."
      },
      {
        "id": "3.4",
        "t": "Buyer adds its item numbers to SNSPL’s PI — the PI becomes the PO",
        "s": "SNSPL sends the PI with quantities; buyer adds item numbers.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "SNSPL PI",
        "out": "PI with buyer item numbers = PO",
        "docs": [
          "Proforma invoice (PI)"
        ],
        "fields": [
          "PI no.",
          "Buyer item no.",
          "Qty"
        ],
        "req": "A PI returned with buyer item numbers is accepted as the PO and numbered as both.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "3.5",
        "t": "Agency model: PO is in the vendor’s name — SNSPL forwards it to each vendor",
        "s": "The buyer buys from the factory; SNSPL coordinates.",
        "kind": "if",
        "p": "M",
        "app": "built",
        "appnote": "Agency book: 152 formal agency POs; vendor linked on PO header.",
        "who": "Merchandising",
        "in": "Buyer PO",
        "out": "PO forwarded to vendor; vendor acknowledges",
        "docs": [
          "Buyer PO",
          "Factory PI"
        ],
        "fields": [
          "Vendor",
          "Vendor PO ref",
          "Forwarded on",
          "Vendor ack"
        ],
        "rules": [
          "POL-ORD-002: PI must match the PO on quantity and ready date"
        ],
        "req": "PO is forwarded to the vendor from the app, with a sent date and acknowledgement tracked.",
        "only": [
          "waldo",
          "uk"
        ]
      },
      {
        "id": "3.6",
        "t": "To confirm — trading model: does SNSPL issue its own PO to the factory?",
        "s": "Global Praise path. If yes, the trader PO links to the buyer PO.",
        "kind": "confirm",
        "p": "L",
        "app": "partly",
        "appnote": "PO header has a trader PO no. and a linked PO id with link confidence.",
        "who": "Merchandising",
        "in": "Buyer PO naming Global Praise",
        "out": "Trader PO to factory",
        "docs": [
          "Trader PO"
        ],
        "q": "In the trading model, does SNSPL issue its own PO to the factory? (Walkthrough audio was unclear.)",
        "only": [
          "gp"
        ]
      },
      {
        "id": "3.7",
        "t": "Map buyer POs to vendor POs (many-to-many)",
        "s": "The same vendor to another port is a separate PO and address.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "Link between buyer PO and trader PO exists; pairs that are not printed together stay unlinked.",
        "who": "Merchandising",
        "in": "Buyer POs, vendor list",
        "out": "Mapping table",
        "fields": [
          "Buyer PO",
          "Vendor PO",
          "Port",
          "Address"
        ],
        "req": "One screen shows buyer POs on one side and vendor POs on the other, with links.",
        "q": "Loving Pets writes both 8435 and 000008435-1 — are they the same PO?"
      },
      {
        "id": "3.8",
        "t": "Payment terms fixed per buyer–factory pair",
        "s": "FOB or DDP, e.g. 90 days.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "Terms are read as written on documents; 813 of 889 POs have none captured.",
        "who": "Accounts",
        "in": "PO / PI",
        "out": "Terms on the order",
        "fields": [
          "Term",
          "Days",
          "Basis (BL date / ship docs)",
          "Incoterm"
        ],
        "ex": [
          [
            "Terms in the data",
            "T/T against B/L (22) · TT copy against scanned docs (17) · 30% advance, 70% against BL copy (15)"
          ]
        ],
        "req": "Terms are stored on the buyer–factory pair and copied to each new PO, with the due date computed."
      },
      {
        "id": "3.9",
        "t": "Find the order: PO no., then PI no., then invoice no., then ask the PO owner",
        "s": "The fallback order for matching any mail or document to an order.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "PO master already holds the PO, PI and invoice numbers per order. The fallback chain and the “ask the owner” prompt do not exist yet.",
        "who": "Operations",
        "in": "Any incoming mail or document",
        "out": "The order it belongs to, or a question to the PO owner",
        "fields": [
          "PO no.",
          "PI no.",
          "Invoice no.",
          "PO owner"
        ],
        "rules": [
          "Match on PO no., else PI no., else invoice no., else ask the PO owner"
        ],
        "req": "Every document is matched to an order by PO number first, then PI number, then invoice number. If none match, the system asks the PO owner instead of guessing."
      },
      {
        "id": "3.10",
        "t": "One vendor PO per supplier and per destination port, drafted from the directories",
        "s": "When a buyer PO arrives, each item goes to its supplier automatically.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "who": "Merchandising",
        "in": "Buyer PO (e.g. Waldo); product master; vendor master",
        "out": "Draft vendor POs with margin per PO",
        "fields": [
          "Item",
          "Supplier",
          "Destination port",
          "Price from directory",
          "Margin"
        ],
        "req": "For every buyer PO, each item is matched to its supplier through the product and vendor directories, and one PO per supplier and port is drafted with the margin shown."
      },
      {
        "id": "3.11",
        "t": "Optimise POs by cohort: port, vendor, PO status and active offers",
        "s": "Group open POs so containers fill and nothing is missed.",
        "kind": "all",
        "p": "S",
        "app": "none",
        "who": "Operations (Nishant owns the design)",
        "in": "Open POs, offers, ports",
        "out": "Grouped view that feeds container planning (3.1)",
        "fields": [
          "Port",
          "Vendor",
          "PO status",
          "Active offer"
        ],
        "req": "POs can be grouped by port, vendor, status and active offer, and the groups feed container planning."
      },
      {
        "id": "3.12",
        "t": "One separate mailbox collects every order mail",
        "s": "A unique email ID keeps all incoming information in one place and keeps closed containers as their own process.",
        "kind": "confirm",
        "p": "S",
        "app": "none",
        "who": "Operations",
        "in": "All order mail",
        "out": "Central order inbox",
        "fields": [
          "Mailbox",
          "Owner"
        ],
        "req": "All order mail reaches one dedicated address, and a closed container is processed on its own."
      },
      {
        "id": "3.13",
        "t": "Factory confirms the PO",
        "s": "The factory sends back its PI or a written OK: quantity, price and ready date.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "who": "Merchandising",
        "in": "Factory PO",
        "out": "Factory PI / confirmation with ready date",
        "fields": [
          "Confirmed on",
          "Ready date",
          "Quantity",
          "Price"
        ],
        "req": "The order shows whether the factory has confirmed. If no confirmation arrives within a set number of days, the agent chases the factory.",
        "q": "How many days should SNSPL wait for the factory to confirm before chasing?"
      },
      {
        "id": "3.G",
        "t": "Exit gate — PO matches the offer; tracker ID set",
        "s": "Items, prices, quantity, CBM and terms checked. PO no. → PI no. → invoice no. → ask the PO owner.",
        "kind": "gate",
        "p": "M",
        "app": "built",
        "appnote": "PO check exists; 98 amendments (qty 49, amount 47) and 38 discrepancies (amount 16, short-ship 11, price spread 6, qty 5) are logged.",
        "who": "Merchandising",
        "in": "PO, offer, PI",
        "out": "Matched order; one tracker ID",
        "fields": [
          "PO no.",
          "PI no.",
          "Invoice no.",
          "PO owner",
          "Mismatches"
        ],
        "rules": [
          "POL-ORD-002: PI must match the PO on quantity and ready date"
        ],
        "req": "A mismatch between PO, offer and PI is shown as a list to fix, with who raised it and when."
      }
    ]
  },
  {
    "id": 4,
    "name": "Pre-production release",
    "one": "Artwork, packaging and release-for-manufacture",
    "dept": "Merchandising",
    "gate": "All approvals in place → manufacturing starts",
    "appBone": "Between PO and production",
    "steps": [
      {
        "id": "4.1",
        "t": "Buyer supplies artwork; artwork released with the order",
        "s": "UK pet-food buyer sends artwork.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Buyer artwork",
        "out": "Artwork released to factory",
        "docs": [
          "Artwork file"
        ],
        "fields": [
          "Artwork version",
          "Received",
          "Sent to factory"
        ],
        "ex": [
          [
            "SLIED NO-17 — Artworks",
            "a real artwork sheet"
          ]
        ],
        "req": "Artwork version is tracked against the PO.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "4.2",
        "t": "Printed packaging: physical print samples go to the buyer",
        "s": "Cannot be approved online; the final OK may arrive as a video.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Merchandising",
        "in": "Printed samples",
        "out": "Final OK (video or mail)",
        "req": "Print-sample dispatch and the buyer’s OK are logged; video is accepted as evidence.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "4.3",
        "t": "Buyer-system release (Waldo): RFM must be in Waldo’s system",
        "s": "Release for Manufacturing. Production may start earlier, but the forwarder will not book without it.",
        "kind": "if",
        "p": "M",
        "app": "none",
        "who": "Merchandising",
        "in": "Waldo PO",
        "out": "RFM recorded",
        "fields": [
          "RFM date",
          "RFM reference"
        ],
        "rules": [
          "No booking without RFM"
        ],
        "req": "Booking stays blocked until the RFM date is recorded.",
        "only": [
          "waldo"
        ]
      },
      {
        "id": "4.G",
        "t": "Exit gate — all approvals in place → manufacturing starts",
        "s": "",
        "kind": "gate",
        "p": "M",
        "app": "none",
        "who": "Merchandising",
        "in": "Approvals, RFM, artwork",
        "out": "Production start confirmed",
        "req": "A single “clear to produce” status on the order with the checklist behind it."
      }
    ]
  },
  {
    "id": 5,
    "name": "Production & QC",
    "one": "Factory makes the goods; SNSPL follows up and checks quality",
    "dept": "Production and QA",
    "gate": "QC OK-to-proceed on email, not WhatsApp",
    "appBone": "Stage 2 of 5 in the app: Production and inspection (45-day standard)",
    "steps": [
      {
        "id": "5.1",
        "t": "Production; SNSPL follows up with the factory",
        "s": "Regular chasing until the goods are nearly ready.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "Stage is drawn from mail; days against the 45-day standard are shown. No follow-up reminders yet.",
        "who": "Production and QA",
        "in": "PI, ready date",
        "out": "Production status updates",
        "fields": [
          "Promised ready date",
          "Last factory update",
          "Days in stage"
        ],
        "req": "Orders late against the promised ready date are listed with the last factory contact."
      },
      {
        "id": "5.2",
        "t": "Factory emails when about 80% is ready",
        "s": "The trigger to arrange inspection.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "who": "Production and QA",
        "in": "Factory email",
        "out": "Inspection date planned",
        "fields": [
          "% ready",
          "Date told",
          "Inspection date"
        ],
        "req": "An “80% ready” mail starts the inspection step and proposes a date."
      },
      {
        "id": "5.3",
        "t": "Quality check / inspection",
        "s": "An inspector visits; the report says pass or fail. If not right, goods are re-made.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "17 inspection threads and 1 inspection report in the mail; pass/fail not stored as a field.",
        "who": "Production and QA",
        "in": "Goods ~80% ready",
        "out": "Inspection report: pass / rework",
        "docs": [
          "Inspection report (PDI)"
        ],
        "fields": [
          "Inspector",
          "Date",
          "AQL",
          "Result",
          "Defects",
          "Photos"
        ],
        "rules": [
          "POL-PRD-002: final inspection passed before booking"
        ],
        "ex": [
          [
            "Inspection pictures — PO 20719",
            "a real inspection report PDF"
          ],
          [
            "PPT 30 PDI / PPT 31 inspection report",
            "trading sample set"
          ]
        ],
        "req": "Inspection result is a field (pass / rework / waived) and booking is blocked unless pass or waived."
      },
      {
        "id": "5.4",
        "t": "Food: chemical analysis during production",
        "s": "Certificate of analysis work happens mid-production, not at the end.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "QA",
        "in": "Samples from the batch",
        "out": "Lab result for the certificate of analysis",
        "fields": [
          "Batch",
          "Lab",
          "Sample sent",
          "Result"
        ],
        "req": "The order shows when the lab sample is due during production.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "5.5",
        "t": "Track factory delivery performance over 12, 6, 3 and 1 months",
        "s": "Promised against actual ship date, per factory.",
        "kind": "all",
        "p": "S",
        "app": "none",
        "who": "Operations",
        "in": "Promised and actual ready dates",
        "out": "Delivery score on the factory record",
        "fields": [
          "Factory",
          "Promised date",
          "Actual date",
          "Days late"
        ],
        "req": "The factory record shows how late or on time it has been over 12, 6, 3 and 1 months, and this feeds the choice of factory."
      },
      {
        "id": "5.G",
        "t": "Exit gate — QC OK-to-proceed on email",
        "s": "Not on WhatsApp.",
        "kind": "gate",
        "p": "M",
        "app": "partly",
        "appnote": "POL-PRD-002 is checked from mail.",
        "who": "Production and QA",
        "in": "Inspection report",
        "out": "OK-to-proceed",
        "rules": [
          "POL-PRD-002"
        ],
        "req": "OK-to-proceed is linked to the email it came from."
      }
    ]
  },
  {
    "id": 6,
    "name": "Booking & loading",
    "one": "Container booking, packing list, stuffing and sailing",
    "dept": "Logistics",
    "gate": "Container loaded and on board",
    "appBone": "Stage 3 of 5 in the app: Booking (10-day standard)",
    "steps": [
      {
        "id": "6.0",
        "t": "Work out CBM per item and container fill",
        "s": "Height × length × width gives volume; check what fills a container.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "27 CBM sheets read from mail; container check exists on deals.",
        "who": "Logistics",
        "in": "Item dimensions, qty",
        "out": "Containers needed, leftover volume",
        "fields": [
          "Carton L × W × H",
          "Cartons",
          "CBM",
          "Container type",
          "Fill %"
        ],
        "req": "CBM is computed from carton size and qty; the app suggests how many containers."
      },
      {
        "id": "6.1",
        "t": "Book the container about 21 days before dispatch",
        "s": "Request to the buyer’s forwarder → booking approval → confirmation.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "96 orders sit at “Booked”. The whiteboard said dispatch about 30 days — see open question.",
        "who": "Logistics",
        "in": "Ready date, CBM, RFM (Waldo)",
        "out": "Booking confirmation: vessel, ETD",
        "docs": [
          "Booking request",
          "Booking confirmation"
        ],
        "fields": [
          "Booking no.",
          "Forwarder",
          "Vessel / voyage",
          "ETD / ETA",
          "Port of loading / discharge"
        ],
        "ex": [
          [
            "BKGCONF_EID0949971.pdf",
            "a real booking confirmation"
          ],
          [
            "PPT 37 BKG / PPT 42 revised BKG",
            "a booking and its revision"
          ]
        ],
        "req": "Booking due date is computed from the ready date; overdue bookings are flagged.",
        "q": "Booking lead time: 21 or 30 days before dispatch?"
      },
      {
        "id": "6.2",
        "t": "Forwarder gets the packing list / container no. — never the invoice",
        "s": "The invoice price is not shared with the forwarder.",
        "kind": "all",
        "p": "S",
        "app": "none",
        "who": "Logistics",
        "in": "Packing list",
        "out": "Forwarder has container details",
        "docs": [
          "Packing list"
        ],
        "rules": [
          "Do not send commercial invoice to the forwarder"
        ],
        "req": "Sending to a forwarder attaches the packing list only and warns if an invoice is attached."
      },
      {
        "id": "6.3",
        "t": "Full container: stuffed at the factory, railed to Mundra",
        "s": "Always for the UK pet-food buyer; for Waldo when volume fills a container.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Logistics",
        "in": "Booking",
        "out": "Container sealed at factory",
        "fields": [
          "Container no.",
          "Seal no.",
          "Stuffing date"
        ],
        "only": [
          "waldo",
          "uk"
        ]
      },
      {
        "id": "6.4",
        "t": "Consolidation (Waldo): stuffed at the port / CFS",
        "s": "Goods from several vendors are combined.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Logistics",
        "in": "Goods from several vendors",
        "out": "Consolidated container",
        "fields": [
          "CFS",
          "Cut-off",
          "Vendors in container"
        ],
        "q": "What is ICL’s role — consolidator or warehouse? (Named on the whiteboard; shipment mails come from icl-india.com.)",
        "only": [
          "waldo"
        ]
      },
      {
        "id": "6.5",
        "t": "Irradiation (UK pet-food): goods go to an irradiation facility en route to Mumbai",
        "s": "Stuffed after irradiation, not at the factory.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Logistics",
        "in": "Packed goods",
        "out": "Irradiation certificate; container stuffed after",
        "docs": [
          "Irradiation certificate"
        ],
        "fields": [
          "Facility",
          "Date in / out",
          "Certificate no."
        ],
        "req": "For orders needing irradiation, the plan shows the extra leg and blocks factory stuffing.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "6.6",
        "t": "Exporter formalities: shipping bill, VGM, e-dispatch",
        "s": "Statutory, not buyer-driven.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "10 shipping bills read in the data.",
        "who": "Logistics",
        "in": "Invoice, packing list",
        "out": "Shipping bill, VGM filed",
        "docs": [
          "Shipping bill",
          "VGM"
        ],
        "fields": [
          "Shipping bill no.",
          "Date",
          "VGM weight"
        ],
        "ex": [
          [
            "PPT 47 SB.pdf",
            "a real shipping bill"
          ]
        ]
      },
      {
        "id": "6.7",
        "t": "Container photos to the buyer",
        "s": "Proof of loading.",
        "kind": "all",
        "p": "S",
        "app": "none",
        "who": "Logistics",
        "in": "Loading photos",
        "out": "Buyer has photos",
        "req": "Photos attach to the order and show when they were sent."
      },
      {
        "id": "6.8",
        "t": "India-side charges: CHA, port and freight",
        "s": "Customs agent, port and freight bills raised in India.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "who": "Logistics and Accounts",
        "in": "CHA, port and freight bills",
        "out": "Charges booked to the right party",
        "fields": [
          "Bill",
          "Amount",
          "Paid by",
          "Recharged to"
        ],
        "req": "Each India-side bill is linked to the order with who pays it: SNSPL, the factory or the buyer.",
        "q": "Who pays the India-side charges for each buyer: SNSPL, the factory or the buyer?"
      },
      {
        "id": "6.9",
        "t": "Vessel sails from India",
        "s": "Departure date, B/L number and vessel are recorded.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "who": "Logistics",
        "in": "Forwarder sailing notice",
        "out": "ETD, B/L no., vessel",
        "fields": [
          "ETD",
          "Vessel",
          "B/L no.",
          "Container no."
        ],
        "req": "The order records the sailing date and B/L number, and the agent tracks the vessel until it arrives."
      },
      {
        "id": "6.10",
        "t": "Food and treats: lab test, then to the port for stuffing",
        "s": "Optional. Samples go to the lab; once the report is in, goods go to the port and are filled into the container.",
        "kind": "if",
        "p": "M",
        "app": "none",
        "who": "QA and Logistics",
        "in": "Goods booked; lab sample",
        "out": "Lab report; container stuffed at port",
        "fields": [
          "Lab",
          "Sample sent",
          "Report received",
          "Stuffed at port on"
        ],
        "req": "For food items the order waits for the lab report before the goods move to the port. Other products skip this step.",
        "q": "Which products need a lab test before shipping — all food and treats, or only some buyers?",
        "only": [
          "uk"
        ]
      },
      {
        "id": "6.G",
        "t": "Exit gate — container loaded and on board",
        "s": "Bill of lading date is the shipping date.",
        "kind": "gate",
        "p": "M",
        "app": "built",
        "appnote": "Shipped = 55 orders; actual ship date on PO header.",
        "who": "Logistics",
        "in": "Loaded container",
        "out": "On-board confirmation",
        "fields": [
          "Actual ship date",
          "B/L no.",
          "Container no."
        ]
      }
    ]
  },
  {
    "id": 7,
    "name": "Shipping documents",
    "one": "Invoice, packing list, B/L and certificates sent and approved",
    "dept": "Documentation",
    "gate": "Documents accepted by the buyer",
    "appBone": "Stage 4 of 5 in the app: Shipping documents (10-day standard)",
    "steps": [
      {
        "id": "7.1",
        "t": "Cross-check invoice, packing list and B/L against each other",
        "s": "The most frequent source of error.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "Invoice register exists; 331 of 500 sampled threads are booking or shipping documents.",
        "who": "Documentation",
        "in": "Invoice, packing list, B/L draft",
        "out": "Consistent document set",
        "docs": [
          "Commercial invoice",
          "Packing list",
          "Bill of lading"
        ],
        "fields": [
          "Qty",
          "Value",
          "Weight",
          "Container no.",
          "Consignee",
          "Dates"
        ],
        "rules": [
          "POL-DOC-002: full document set before payment is asked"
        ],
        "ex": [
          [
            "Documents read in PO Master",
            "380 invoices · 272 packing lists · 104 B/Ls · 21 telex releases"
          ]
        ],
        "req": "A side-by-side check of the three documents flags any mismatched figure before they go out."
      },
      {
        "id": "7.2",
        "t": "Trading model: invoice and packing list raised on Global Praise",
        "s": "The papers carry Global Praise as seller.",
        "kind": "if",
        "p": "M",
        "app": "partly",
        "appnote": "632 “GP invoice” documents recognised; numbering like GP/25-26/091.",
        "who": "Documentation",
        "in": "Factory invoice",
        "out": "GP invoice + packing list",
        "docs": [
          "Global Praise invoice"
        ],
        "fields": [
          "GP invoice no.",
          "Buyer",
          "Value",
          "Link to factory invoice"
        ],
        "only": [
          "gp"
        ]
      },
      {
        "id": "7.3",
        "t": "Health certificate: issued after sailing, buyer approves, original sent",
        "s": "Needs container data, so it comes after the vessel leaves.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Documentation",
        "in": "Container data, sailing date",
        "out": "Original health certificate to buyer",
        "docs": [
          "Health certificate"
        ],
        "fields": [
          "Certificate no.",
          "Issue date",
          "Approved by buyer?",
          "Original sent (AWB)"
        ],
        "req": "Health-certificate step opens at B/L date and tracks approval and courier of the original.",
        "only": [
          "uk"
        ]
      },
      {
        "id": "7.4",
        "t": "Food: CoA included in the final document set",
        "s": "The lab certificate from stage 2 travels with the shipment papers.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Documentation",
        "in": "CoA",
        "out": "CoA in the set",
        "docs": [
          "Certificate of Analysis (CoA)"
        ],
        "only": [
          "uk"
        ]
      },
      {
        "id": "7.5",
        "t": "B/L draft approval; telex release or surrender after payment",
        "s": "Agency: factory holds the original B/L until paid. Buyers ask SNSPL to make sure telex is sent.",
        "kind": "all",
        "p": "M",
        "app": "partly",
        "appnote": "21 surrender/telex documents found.",
        "who": "Documentation",
        "in": "B/L draft, payment receipt",
        "out": "B/L approved; released or held",
        "docs": [
          "B/L draft",
          "Surrender telex"
        ],
        "fields": [
          "B/L draft approved on",
          "Release type (telex / original)",
          "Released on"
        ],
        "req": "Release status (held / released) is shown next to the payment status."
      },
      {
        "id": "7.6",
        "t": "Final set to the buyer’s documentation team for payment",
        "s": "Waldo: the buyer’s documentation team clears payment.",
        "kind": "if",
        "p": "M",
        "app": "none",
        "who": "Documentation",
        "in": "Final set",
        "out": "Buyer acceptance",
        "req": "Date sent and date accepted are recorded.",
        "only": [
          "waldo"
        ]
      },
      {
        "id": "7.9",
        "t": "Buyer receives the shipping documents",
        "s": "The buyer confirms the document set has arrived.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "who": "Documentation",
        "in": "Final document set sent",
        "out": "Buyer confirms receipt",
        "fields": [
          "Sent on",
          "Received on",
          "Courier / email ref"
        ],
        "req": "The order records when the buyer received the documents, so payment terms that start from documents can be tracked."
      },
      {
        "id": "7.G",
        "t": "Exit gate — documents accepted by the buyer",
        "s": "Payment can now be asked for.",
        "kind": "gate",
        "p": "M",
        "app": "partly",
        "appnote": "POL-DOC-002 checked from mail.",
        "who": "Documentation",
        "in": "Document set",
        "out": "Acceptance",
        "rules": [
          "POL-DOC-002"
        ],
        "req": "“Docs accepted” is a status with date and the email it came from."
      }
    ]
  },
  {
    "id": 8,
    "name": "Payment & close",
    "one": "Cash in, commission billed, order closed",
    "dept": "Accounts",
    "gate": "Cash received; PO closed",
    "appBone": "Stage 5 of 5 in the app: Payment (30-day standard)",
    "steps": [
      {
        "id": "8.1",
        "t": "DDP: US-side costs (shipping, tariff / duty, warehousing) paid before the buyer pays",
        "s": "Only for buyers on DDP.",
        "kind": "if",
        "p": "S",
        "app": "none",
        "who": "Accounts",
        "in": "Landed-cost bills",
        "out": "Costs paid and netted",
        "fields": [
          "Cost head",
          "Amount",
          "Paid on"
        ],
        "q": "Which buyers are on DDP, and who pays US duty and warehousing?",
        "tbc": true
      },
      {
        "id": "8.2",
        "t": "Buyer pays at the agreed terms; SNSPL earns commission (agency) or margin (trading)",
        "s": "Different money legs for each model.",
        "kind": "all",
        "p": "M",
        "app": "built",
        "appnote": "Payment ledger and bank-statement matching exist. 1,456 payment rows, but 1,300 are still “pending” proof.",
        "who": "Accounts",
        "in": "Document set, terms",
        "out": "Buyer payment received",
        "fields": [
          "Leg",
          "Expected",
          "Received",
          "Date",
          "Bank ref",
          "Proof"
        ],
        "rules": [
          "POL-PAY-001: buyer pays by the due date"
        ],
        "ex": [
          [
            "Payment legs in the data",
            "buyer→factory 771 · buyer→trader 267 · commission 203 · freight 163 · trader→factory 37"
          ],
          [
            "Proof",
            "TT cited 83 · payment advice 72 · bank statement 1 · pending 1,300"
          ]
        ],
        "req": "Each payment leg has expected and received amounts and the proof that backs it."
      },
      {
        "id": "8.3",
        "t": "FX converted at the bank; rates are poor",
        "s": "An estimated ₹2–3 lakh lost in a year.",
        "kind": "all",
        "p": "L",
        "app": "partly",
        "appnote": "USD/INR rate is read and stored; no bank-rate comparison.",
        "who": "Accounts",
        "in": "Bank credit advice",
        "out": "INR received, rate used",
        "fields": [
          "USD",
          "Rate",
          "INR credited",
          "Bank charges"
        ],
        "ex": [
          [
            "Waldo commission",
            "instructed USD 22,013.24, settled USD 21,993.20 — short"
          ]
        ],
        "req": "Shows the rate used per receipt against a reference rate so the loss is visible."
      },
      {
        "id": "8.4",
        "t": "Bill SNSPL commission",
        "s": "Factory-paid: INR tax invoice (SNSPL/T). Buyer-paid: USD export invoice (SNSPL/E).",
        "kind": "all",
        "p": "M",
        "app": "built",
        "appnote": "Commission book: 139 rows; 3.25% is the most common rate (96 rows). Unbilled commission is listed per PO.",
        "who": "Accounts",
        "in": "Factory invoice, PO value, FX rate",
        "out": "Commission invoice",
        "docs": [
          "Commission invoice"
        ],
        "fields": [
          "Basis",
          "Rate",
          "Amount",
          "Invoice no.",
          "Billed to",
          "Received",
          "Balance"
        ],
        "req": "Unbilled and unpaid commission is one list, grouped by who owes it.",
        "q": "Who owes SNSPL commission — the buyer, the factory or the trader — on each order?"
      },
      {
        "id": "8.5",
        "t": "Close the PO; leftovers carry only if the item recurs in a new PO",
        "s": "",
        "kind": "all",
        "p": "S",
        "app": "partly",
        "appnote": "Status “Paid” = 33 orders.",
        "who": "Accounts",
        "in": "Zero balance",
        "out": "PO closed",
        "fields": [
          "Closed on",
          "Leftover qty",
          "Carried to PO"
        ],
        "req": "Closing needs zero balance on every leg; leftovers can be carried to a new PO."
      },
      {
        "id": "8.6",
        "t": "Review bank and FX rates: about 2 to 3 lakh lost last year",
        "s": "SNSPL gets poor rates because it is a commission agent, not a factory.",
        "kind": "all",
        "p": "S",
        "app": "none",
        "who": "Accounts",
        "in": "Bank advices; conversion rates",
        "out": "Loss quantified; a plan for better rates",
        "fields": [
          "Receipt",
          "Rate obtained",
          "Reference rate",
          "Loss"
        ],
        "req": "Each receipt records the rate obtained against a reference rate, so the loss can be seen per order."
      },
      {
        "id": "8.7",
        "t": "Goods arrive at the buyer’s port — journey ends",
        "s": "Arrival at the destination port, release to the buyer, destination charges settled.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "who": "Logistics",
        "in": "ETA, arrival notice",
        "out": "Order closed for logistics",
        "fields": [
          "ETA",
          "Arrived on",
          "Port",
          "Destination charges"
        ],
        "req": "The order records the arrival date at the buyer's port. That is the end of the journey."
      },
      {
        "id": "8.8",
        "t": "Payment release: factory, forwarder and others paid",
        "s": "After arrival, every payment out of the order is released.",
        "kind": "all",
        "p": "M",
        "app": "none",
        "who": "Accounts",
        "in": "Buyer payment received",
        "out": "Factory and other payments released",
        "fields": [
          "Payee",
          "Amount",
          "Released on",
          "Proof"
        ],
        "req": "Each outgoing payment (factory, forwarder, others) is marked released with date and amount before the commission is billed."
      },
      {
        "id": "8.G",
        "t": "Exit gate — cash received, PO closed",
        "s": "",
        "kind": "gate",
        "p": "M",
        "app": "built",
        "who": "Accounts",
        "in": "All legs settled",
        "out": "Closed order",
        "rules": [
          "POL-PAY-001"
        ],
        "req": "Closed status requires all legs received and commission billed."
      }
    ]
  }
];

export const SNSPL_DOCS: ProcessDocDef[] = [
  {
    "id": "Offer sheet",
    "st": 1,
    "from": "SNSPL",
    "to": "Buyer",
    "what": "Prices offered, built from factory quotes plus margin. Start of the record.",
    "key": [
      "Items",
      "Prices",
      "Validity",
      "Version"
    ],
    "next": "Buyer PO"
  },
  {
    "id": "Factory quotation",
    "st": 1,
    "from": "Factory",
    "to": "SNSPL",
    "what": "Price, MOQ and lead time per item.",
    "key": [
      "Item",
      "Unit price",
      "MOQ",
      "Lead time"
    ],
    "next": "Offer sheet"
  },
  {
    "id": "Certificate of Analysis (CoA)",
    "st": 2,
    "from": "Third-party lab",
    "to": "SNSPL → buyer",
    "what": "Food/ingredient test result; needed before PI or PO and again in the final document set.",
    "key": [
      "Product",
      "Lab",
      "Date"
    ],
    "next": "Proforma invoice (PI)"
  },
  {
    "id": "Label mock-up",
    "st": 2,
    "from": "SNSPL",
    "to": "Buyer",
    "what": "Label for the destination (UK vs EU).",
    "key": [
      "Destination",
      "Version"
    ],
    "next": "Buyer PO"
  },
  {
    "id": "Buyer PO",
    "st": 3,
    "from": "Buyer",
    "to": "SNSPL / vendor",
    "what": "What the buyer wants. Waldo sends XML + zip; some are scans.",
    "key": [
      "PO no.",
      "Vendor",
      "Lines + UPC",
      "Port",
      "Terms"
    ],
    "next": "Proforma invoice (PI)"
  },
  {
    "id": "Proforma invoice (PI)",
    "st": 3,
    "from": "Factory (or SNSPL)",
    "to": "Buyer",
    "what": "Factory’s confirmation of quantity, price and ready date; must match the PO.",
    "key": [
      "PI no.",
      "Qty",
      "Price",
      "Ready date"
    ],
    "next": "Artwork file"
  },
  {
    "id": "Trader PO",
    "st": 3,
    "from": "SNSPL",
    "to": "Factory",
    "what": "Only if the trading model issues a PO to the factory (to confirm).",
    "key": [
      "Trader PO no.",
      "Link to buyer PO"
    ],
    "next": "Proforma invoice (PI)"
  },
  {
    "id": "CBM sheet",
    "st": 3,
    "from": "SNSPL / factory",
    "to": "Buyer / forwarder",
    "what": "Volume per item and container plan.",
    "key": [
      "Carton size",
      "CBM",
      "Container fill"
    ],
    "next": "Booking request"
  },
  {
    "id": "Artwork file",
    "st": 4,
    "from": "Buyer",
    "to": "Factory",
    "what": "Print artwork for packaging; released with the order.",
    "key": [
      "Version",
      "Date"
    ],
    "next": "Inspection report (PDI)"
  },
  {
    "id": "Inspection report (PDI)",
    "st": 5,
    "from": "Inspector",
    "to": "SNSPL",
    "what": "Pre-shipment inspection with pass/fail and photos.",
    "key": [
      "Result",
      "AQL",
      "Defects",
      "Photos"
    ],
    "next": "Booking request"
  },
  {
    "id": "Booking request",
    "st": 6,
    "from": "SNSPL",
    "to": "Forwarder",
    "what": "Asks for space about 21 days before dispatch.",
    "key": [
      "Ready date",
      "CBM",
      "Port"
    ],
    "next": "Booking confirmation"
  },
  {
    "id": "Booking confirmation",
    "st": 6,
    "from": "Forwarder",
    "to": "SNSPL",
    "what": "Vessel, ETD, booking no.",
    "key": [
      "Booking no.",
      "Vessel",
      "ETD",
      "ETA"
    ],
    "next": "Packing list"
  },
  {
    "id": "Packing list",
    "st": 6,
    "from": "Factory / SNSPL",
    "to": "Forwarder, buyer",
    "what": "Cartons, weights, container no. The forwarder gets this, never the invoice.",
    "key": [
      "Cartons",
      "Gross wt",
      "Container no."
    ],
    "next": "Commercial invoice"
  },
  {
    "id": "Shipping bill",
    "st": 6,
    "from": "Exporter",
    "to": "Customs",
    "what": "Statutory export filing with VGM.",
    "key": [
      "SB no.",
      "Date"
    ],
    "next": "Bill of lading"
  },
  {
    "id": "Irradiation certificate",
    "st": 6,
    "from": "Facility",
    "to": "SNSPL",
    "what": "For goods that must be irradiated before stuffing.",
    "key": [
      "Facility",
      "Date",
      "Cert no."
    ],
    "next": "Bill of lading"
  },
  {
    "id": "Commercial invoice",
    "st": 7,
    "from": "Factory or Global Praise",
    "to": "Buyer",
    "what": "Value of the shipment; the seller depends on the model.",
    "key": [
      "Invoice no.",
      "Value",
      "Qty",
      "Terms"
    ],
    "next": "Bill of lading"
  },
  {
    "id": "Global Praise invoice",
    "st": 7,
    "from": "Global Praise",
    "to": "Buyer",
    "what": "Trading model invoice, numbered GP/yy-yy/nnn (632 recognised).",
    "key": [
      "GP invoice no.",
      "Value"
    ],
    "next": "Bill of lading"
  },
  {
    "id": "Bill of lading",
    "st": 7,
    "from": "Carrier / forwarder",
    "to": "Buyer",
    "what": "Draft then final. Its date is the shipping date.",
    "key": [
      "B/L no.",
      "Vessel",
      "Consignee",
      "Date"
    ],
    "next": "Surrender telex"
  },
  {
    "id": "B/L draft",
    "st": 7,
    "from": "Forwarder",
    "to": "SNSPL",
    "what": "Checked against invoice and packing list before it is finalised.",
    "key": [
      "Consignee",
      "Container",
      "Weights"
    ],
    "next": "Bill of lading"
  },
  {
    "id": "Health certificate",
    "st": 7,
    "from": "Authority",
    "to": "Buyer",
    "what": "Issued after sailing for the UK pet-food buyer.",
    "key": [
      "Cert no.",
      "Date"
    ],
    "next": "Surrender telex"
  },
  {
    "id": "Surrender telex",
    "st": 7,
    "from": "Forwarder / factory",
    "to": "Buyer",
    "what": "Release of the cargo, often after payment.",
    "key": [
      "B/L no.",
      "Released on"
    ],
    "next": "Payment advice"
  },
  {
    "id": "Payment advice",
    "st": 8,
    "from": "Bank",
    "to": "SNSPL / factory",
    "what": "Proof of money received. Also TT copy and bank statements.",
    "key": [
      "Amount",
      "Date",
      "Bank ref"
    ],
    "next": "Commission invoice"
  },
  {
    "id": "Commission invoice",
    "st": 8,
    "from": "SNSPL",
    "to": "Factory or buyer",
    "what": "SNSPL/T (INR tax invoice) or SNSPL/E (USD export invoice).",
    "key": [
      "Basis",
      "Rate",
      "Amount",
      "Billed to"
    ]
  }
];

export const SNSPL_OPEN_QUESTIONS: OpenQuestion[] = [
  {
    "q": "Is Global Praise a US importer buying for Waldo, with SNSPL selling to it?",
    "stage": 3,
    "who": "Walkthrough"
  },
  {
    "q": "In the trading model, does SNSPL issue its own PO and invoice to the factory?",
    "stage": 3,
    "who": "Walkthrough"
  },
  {
    "q": "What is the UK pet-food buyer’s name, and does it buy for the EU too?",
    "stage": 2,
    "who": "Walkthrough"
  },
  {
    "q": "Booking lead time: 21 or 30 days before dispatch?",
    "stage": 6,
    "who": "Walkthrough / whiteboard"
  },
  {
    "q": "Which buyers are on DDP, and who pays US duty and warehousing?",
    "stage": 8,
    "who": "Walkthrough"
  },
  {
    "q": "Who is the Mexico importer (e.g. the “Lorenzo Martinez” plastics email) and how does its flow differ?",
    "stage": 3,
    "who": "Walkthrough"
  },
  {
    "q": "Waldo is a US retailer in the walkthrough, but master data holds “Waldos Dolar Mart de Mexico” with discharge at Lázaro Cárdenas. Which legal entity places the POs?",
    "stage": 3,
    "who": "Data"
  },
  {
    "q": "What does ICL do — consolidator, warehouse, or both?",
    "stage": 6,
    "who": "Whiteboard"
  },
  {
    "q": "Who owes SNSPL commission on each order — buyer, factory or trader?",
    "stage": 8,
    "who": "PO master"
  },
  {
    "q": "1,134 order mails say “as discussed”, WhatsApp or call. How should WhatsApp decisions be captured?",
    "stage": 1,
    "who": "PO master"
  },
  {
    "q": "Does SNSPL keep an internal item code? None appears on any PO, PI or invoice.",
    "stage": 1,
    "who": "Master data"
  },
  {
    "q": "Is The Pet Dimension only a buyer, or also a vendor on some books?",
    "stage": 3,
    "who": "Master data"
  },
  {
    "q": "Do Loving Pets and PetRageous follow the same path as the three walkthrough buyers? Their conditional steps show as unknown.",
    "stage": 3,
    "who": "This draft"
  },
  {
    "q": "The meeting agreed a six-stage master map; this draft has eight stages. Which stages merge, and where do offer and samples sit?",
    "stage": 1,
    "who": "Walkthrough notes"
  },
  {
    "q": "Payment terms map one-to-one between buyer and factory, held in the factory profile. Should a PO ever override them?",
    "stage": 3,
    "who": "Walkthrough notes"
  },
  {
    "q": "The forwarder starts 30 days before goods are ready, but booking is 21 days. Which clock starts when?",
    "stage": 6,
    "who": "Walkthrough notes"
  },
  {
    "q": "Which place does the irradiation happen at (heard as “Bodha”, on the way to Mumbai), and who runs it?",
    "stage": 6,
    "who": "Walkthrough notes"
  },
  {
    "q": "The notes say one buyer “cannot operate directly” because of global logistics approval. Which buyer, and who approves?",
    "stage": 6,
    "who": "Walkthrough notes"
  },
  {
    "q": "Only about 30% of the process is understood. When is the session with Radha to walk through the destination Excel sheet?",
    "stage": 3,
    "who": "Walkthrough notes"
  },
  {
    "q": "Scanned Waldo / Ruparel POs and two encrypted workbooks are unread. Who can supply readable copies?",
    "stage": 3,
    "who": "Master data"
  }
];

/** UI principles from the client feedback and the whiteboards. */
export const SNSPL_PRINCIPLES: [string, string][] = [
  [
    "One screen first",
    "Start on the 8-stage map. Everything else is reached by clicking down: stage → step → document or party."
  ],
  [
    "Three clicks to any fact",
    "Stage, step, then the document, party or number inside it."
  ],
  [
    "Show only what this step needs",
    "After a PO is forwarded, keep only the fields that matter and collapse the rest (whiteboard 2)."
  ],
  [
    "Email beside the data",
    "Next to each field, show the email it came from, with the sender (whiteboard 4: “data right → email id originator”)."
  ],
  [
    "PO grid under the mail",
    "Mail on top with three panes (attachments, emails, actionables); the PO table beneath, linked both ways (whiteboard 3)."
  ],
  [
    "Pick the buyer once",
    "A buyer lens dims steps that do not apply and keeps the full map visible."
  ],
  [
    "Gates are visible",
    "Every stage ends in a yellow gate that says what must be true before the next stage opens."
  ],
  [
    "Unknowns are marked, not hidden",
    "Dashed red outline = to confirm with SNSPL. Never guess silently."
  ]
];

export const PRIORITY_LABEL: Record<StepPriority, string> = { M: "Must", S: "Should", L: "Later" };
export const APP_STATE_LABEL: Record<StepAppState, string> = { built: "Built", partly: "Partly built", none: "Not built" };
export const KIND_LABEL: Record<StepKind, string> = { all: "Every buyer", if: "Only if…", gate: "Exit gate", confirm: "To confirm" };

export interface FlatStep extends ProcessStepDef {
  stage: number;
  stageName: string;
}

export function allProcessSteps(): FlatStep[] {
  return SNSPL_STAGES.flatMap((s) => s.steps.map((x) => ({ ...x, stage: s.id, stageName: s.name })));
}

/** y = applies, n = not for this buyer, tbc = not known for this buyer yet. */
export function stepAppliesTo(step: ProcessStepDef, lens: BuyerLensId): "y" | "n" | "tbc" {
  if (lens === "all" || !step.only) return "y";
  if (step.only.includes(lens)) return "y";
  if (lens === "lp" || lens === "pr") return "tbc";
  return "n";
}
