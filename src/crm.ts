// Where a booked trial lesson ends up: HubSpot (free CRM) when a token is set, a local JSON-lines file otherwise.

import { appendFileSync, mkdirSync } from "node:fs";

export interface Lead {
  name: string;
  phone: string;
  course: string;
  preferredTime: string;
  notes?: string;
  channel: string;
}

export interface LeadResult {
  ok: boolean;
  where: "hubspot" | "file";
  id?: string;
  error?: string;
}

const HUBSPOT = "https://api.hubapi.com/crm/v3/objects";
const NOTE_TO_CONTACT = 202; // HubSpot-defined association type: note -> contact

export async function saveLead(lead: Lead, token = process.env.HUBSPOT_TOKEN): Promise<LeadResult> {
  if (!token) {
    mkdirSync("data", { recursive: true });
    appendFileSync("data/leads.jsonl", JSON.stringify({ ...lead, at: new Date().toISOString() }) + "\n");
    return { ok: true, where: "file" };
  }

  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const [firstname, ...rest] = lead.name.trim().split(/\s+/);
  const contact = await fetch(`${HUBSPOT}/contacts`, {
    method: "POST",
    headers,
    body: JSON.stringify({ properties: { firstname, lastname: rest.join(" "), phone: lead.phone, lifecyclestage: "lead" } }),
  });
  if (!contact.ok) {
    // 409 = this phone/email is already a contact; still worth a note, but keep it simple here
    return { ok: false, where: "hubspot", error: `contact ${contact.status}: ${(await contact.text()).slice(0, 200)}` };
  }
  const { id } = (await contact.json()) as { id: string };

  const body = [`Lecție de probă: ${lead.course}`, `Când: ${lead.preferredTime}`, `Canal: ${lead.channel}`, lead.notes ? `Note: ${lead.notes}` : ""]
    .filter(Boolean).join("<br>");
  const note = await fetch(`${HUBSPOT}/notes`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      properties: { hs_timestamp: new Date().toISOString(), hs_note_body: body },
      associations: [{ to: { id }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: NOTE_TO_CONTACT }] }],
    }),
  });
  return note.ok ? { ok: true, where: "hubspot", id } : { ok: true, where: "hubspot", id, error: `note ${note.status}` };
}
