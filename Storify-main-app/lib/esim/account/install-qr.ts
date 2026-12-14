import "server-only";

import QRCode from "qrcode";
import { mongoose } from "@/lib/db";
import { EsimNumber, type IEsimNumber } from "@/models/esim-number.model";
import { findOwnedEsim } from "@/lib/esim/account/esims";
import { displayOf } from "@/lib/esim/account/display";
import { installLinks } from "@/lib/esim/fulfillment/install-links";
import { parseLpa } from "@/lib/esim/numbers/install";

/**
 * The install QR code of one of the shopper's eSIMs or numbers, for the QR
 * button on the "My eSIMs" list. Read only when asked, so the list page never
 * carries activation codes; the same owner rule as the detail pages (anything
 * else is null, i.e. "not found"). A number is read as stored — the list does
 * not ask TopConnect.
 */

export interface InstallQr {
  /** PNG data URL, or null when there is no code to install yet. */
  qr: string | null;
  lpa: string | null;
  smdpAddress: string | null;
  matchingId: string | null;
  links: { ios: string; android: string } | null;
  /** The eSIM looks installed already; a QR code usually installs once. */
  installed: boolean;
}

const draw = (code: string) => QRCode.toDataURL(code, { width: 320, margin: 2, errorCorrectionLevel: "M" });

export async function esimInstallQr(userId: string, esimId: string): Promise<InstallQr | null> {
  if (!mongoose.isValidObjectId(userId)) return null;
  const profile = await findOwnedEsim(userId, esimId);
  if (!profile) return null;
  const code = profile.installation?.activationCode || null;
  const smdpAddress = profile.installation?.smdpAddress || null;
  const matchingId = profile.installation?.matchingId || null;
  const lpa = code?.startsWith("LPA:") ? code : smdpAddress && matchingId ? `LPA:1$${smdpAddress}$${matchingId}` : null;
  const display = displayOf({
    status: profile.status,
    lifecycle: profile.lifecycle?.status ?? null,
    topupSupported: false,
    topupWindow: null,
  });
  return {
    qr: code ? await draw(code) : null,
    lpa,
    smdpAddress,
    matchingId,
    links: installLinks(code),
    installed: Boolean(code) && !display.canInstall,
  };
}

export async function numberInstallQr(userId: string, numberId: string): Promise<InstallQr | null> {
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(numberId)) return null;
  const row = await EsimNumber.findOne({
    _id: numberId,
    customer: new mongoose.Types.ObjectId(userId),
    status: "sold",
  })
    .select("+install")
    .lean<Pick<IEsimNumber, "install"> | null>();
  if (!row) return null;
  const lpa = row.install?.lpa?.trim() || null;
  return {
    qr: lpa ? await draw(lpa) : null,
    lpa,
    ...parseLpa(lpa),
    links: installLinks(lpa),
    installed: false,
  };
}
