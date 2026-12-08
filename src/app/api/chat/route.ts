import { NextRequest, NextResponse } from "next/server";
import { proposePeopleUpdate } from "@/lib/trade/people/peopleCommands";
import { streamCompletion } from "@/lib/vibrium/chat";
import { checkRateLimit } from "@/lib/rate-limit";
import { buildGroundedChatMessage } from "@/lib/trade/copilotGrounding";
import { proposeDealUpdate } from "@/lib/trade/copilot/dealUpdates";
import { proposeDealChange } from "@/lib/trade/copilot/dealChange";
import { getVibriumConfig } from "@/lib/vibrium/config";
import type { CommercialModelFilter } from "@/lib/trade/commercialModel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const USER_MESSAGE_MAX = 2000;
const GROUNDED_MESSAGE_MAX = 16000;
const VOICE_TURN_HINT =
  "[Voice turn: the user spoke this question and the reply will be read aloud. " +
  "Keep it short enough to hear (2-4 sentences), in plain spoken English. " +
  "Lead with the answer; avoid tables, long lists, and reading out IDs or menus.]";

const BOOK_FILTERS = new Set<CommercialModelFilter>([
  "all",
  "agency_commission",
  "trader_principal",
]);

function cleanId(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t && t.length <= 160 ? t : undefined;
}

export async function POST(req: NextRequest) {
  try {
    const limited = checkRateLimit(req, "chat", 40, 60_000);
    if (limited) return limited;

    const body = (await req.json()) as {
      contactId?: string;
      message?: string;
      focusDealId?: string;
      /** Deals the previous answer was about — resolves "its", "that PO". */
      activeDealIds?: unknown;
      /** Header Book filter (all | agency_commission | trader_principal). */
      bookFilter?: string;
      voice?: boolean;
    };

    const contactId = (body.contactId || "").trim();
    const userMessage = (body.message || "").trim();
    if (!contactId || contactId.length > 128) {
      return NextResponse.json(
        { error: "Valid contactId is required" },
        { status: 400 },
      );
    }
    if (!userMessage || userMessage.length > USER_MESSAGE_MAX) {
      return NextResponse.json(
        { error: `Message is required (max ${USER_MESSAGE_MAX} chars)` },
        { status: 400 },
      );
    }

    // Always use platform service bot — never trust client-supplied bot ids.
    const { opsCopilotBotId } = getVibriumConfig();
    if (!opsCopilotBotId) {
      return NextResponse.json(
        { error: "Trade Copilot is not configured on the server" },
        { status: 503 },
      );
    }

    const ctx = {
      focusDealId: cleanId(body.focusDealId),
      activeDealIds: Array.isArray(body.activeDealIds)
        ? body.activeDealIds.map(cleanId).filter((x): x is string => Boolean(x)).slice(0, 10)
        : undefined,
      bookFilter: BOOK_FILTERS.has(body.bookFilter as CommercialModelFilter)
        ? (body.bookFilter as CommercialModelFilter)
        : undefined,
    };

    // "Kalpana is handling PO G2625146", "Yukta has left": a team change to confirm in a card.
    const peopleProposal = await proposePeopleUpdate(userMessage, ctx).catch((err) => {
      console.warn("[chat] people proposal failed", err instanceof Error ? err.message : err);
      return null;
    });
    if (peopleProposal) {
      return NextResponse.json(
        { type: "people_update_proposal", proposal: peopleProposal },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    // "Change the PO value of PO 9086 to $12,000", "move PO 9086 to booking": a material change to
    // confirm in a card (saved as a hand-set correction on the deal, with who and when).
    const changeProposal = await proposeDealChange(userMessage, ctx).catch((err) => {
      console.warn("[chat] deal change proposal failed", err instanceof Error ? err.message : err);
      return null;
    });
    if (changeProposal) {
      return NextResponse.json(
        { type: "deal_change_proposal", proposal: changeProposal },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    // "Received $5K from the buyer on WhatsApp for PO 15269" is an update, not a question:
    // answer with a proposal the person confirms in the Copilot card. Nothing is saved here.
    const proposal = await proposeDealUpdate(userMessage, ctx).catch((err) => {
      console.warn("[chat] deal update proposal failed", err instanceof Error ? err.message : err);
      return null;
    });
    if (proposal) {
      return NextResponse.json(
        { type: "deal_update_proposal", proposal },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const grounding = await buildGroundedChatMessage(userMessage, ctx);
    let grounded = grounding.message.slice(0, GROUNDED_MESSAGE_MAX);
    if (body.voice === true) {
      grounded += `\n\n${VOICE_TURN_HINT}`;
    }

    const stream = await streamCompletion(
      contactId,
      grounded,
      req.signal,
      opsCopilotBotId,
    );

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        // Deals this answer is about: "Open" chips + follow-up memory on the client.
        "X-Copilot-Deals": encodeURIComponent(JSON.stringify(grounding.deals)),
      },
    });
  } catch (err) {
    console.error("[chat]", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to complete chat turn",
      },
      { status: 500 },
    );
  }
}
