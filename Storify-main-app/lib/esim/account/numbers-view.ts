/** How "My numbers" is drawn on the My eSIMs page, kept in a cookie so the server draws the shopper's choice. Pure. */

export type NumbersView = "cards" | "list";

export const NUMBERS_VIEW_COOKIE = "esim-numbers-view";

export const numbersViewOf = (value: string | undefined): NumbersView => (value === "list" ? "list" : "cards");
