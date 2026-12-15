import {
  Bell,
  Gift, // [esim-patch] P11
  Heart,
  Wallet,
  LayoutDashboard,
  MapPin,
  MessageSquare,
  Package,
  Settings2,
  Shield,
  Smartphone, // [esim-patch] P11
  LifeBuoy, // [esim-patch] P11
  Ticket, // [esim-patch] P11
  UserPlus, // [esim-patch] P11
  User,
} from "lucide-react";
import type { LoyaltyTier } from "@/types";

export interface AccountStats {
  ordersCount?: number;
  wishlistCount?: number;
  addressesCount?: number;
  notificationsCount?: number;
  loyaltyTier?: LoyaltyTier;
  loyaltyPoints?: number;
}

export interface AccountNavLink {
  labelKey: string;
  labelFallback?: string;
  href: string;
  icon: typeof LayoutDashboard;
  countKey?: keyof AccountStats;
  /**
   * Reached from elsewhere, so the sidebar leaves it out; the top bar still
   * names the page after it.
   */
  hideInSidebar?: boolean;
}

export const dashboardLinks: AccountNavLink[] = [
  {
    labelKey: "common.overview",
    href: "/account",
    icon: LayoutDashboard,
  },
  {
    labelKey: "account.orders",
    href: "/account/orders",
    icon: Package,
    countKey: "ordersCount",
  },
  // [esim-patch] P11 "My eSIMs" in the account navigation.
  {
    labelKey: "esim.account.title",
    labelFallback: "My eSIMs",
    href: "/account/esims",
    icon: Smartphone,
  },
  // [esim-patch] P11 My coupons, the rewards centre and Invite friends, after "My eSIMs".
  {
    labelKey: "esim.coupons.title",
    labelFallback: "My coupons",
    href: "/account/esims/coupons",
    icon: Ticket,
  },
  {
    labelKey: "esim.rewards.centre",
    labelFallback: "Rewards centre",
    href: "/account/esims/rewards",
    icon: Gift,
  },
  {
    labelKey: "esim.referral.title",
    labelFallback: "Invite friends",
    href: "/account/esims/referrals",
    icon: UserPlus,
  },
  // [esim-patch] P11 Gift cards: buy one, redeem one.
  {
    labelKey: "esim.giftCards.title",
    labelFallback: "Gift cards",
    href: "/account/esims/gift-cards",
    icon: Gift,
  },
  {
    labelKey: "common.notifications",
    href: "/account/notifications",
    icon: Bell,
    countKey: "notificationsCount",
    // The top bar's bell opens them.
    hideInSidebar: true,
  },
  {
    // `account.inbox` is a namespace object: t.has() reports true for it but
    // t() throws INSUFFICIENT_PATH, so the raw key was rendered in the sidebar.
    labelKey: "account.inbox.title",
    labelFallback: "Inbox",
    href: "/account/inbox",
    icon: MessageSquare,
  },
  // [esim-patch] P11 "Contact support": a message about an order, eSIM or number.
  {
    labelKey: "esim.support.title",
    labelFallback: "Contact support",
    href: "/account/esims/support",
    icon: LifeBuoy,
  },
  // [esim-patch] P11 "Quotes" taken out of the menu (the eSIM store takes no quote requests); /account/quotes still works.
  {
    labelKey: "account.wishlist",
    href: "/account/wishlist",
    icon: Heart,
    countKey: "wishlistCount",
  },
  {
    // Credit from refunds and from the store, spent at checkout (R8).
    labelKey: "account.storeCredit",
    labelFallback: "Store credit",
    href: "/account/store-credit",
    icon: Wallet,
  },
];

export const settingsLinks: AccountNavLink[] = [
  {
    labelKey: "account.profile",
    href: "/account/profile",
    icon: User,
  },
  {
    labelKey: "customerProfile.preferences",
    href: "/account/preferences",
    icon: Settings2,
  },
  {
    labelKey: "account.addresses",
    href: "/account/addresses",
    icon: MapPin,
    countKey: "addressesCount",
  },
  {
    labelKey: "account.security",
    href: "/account/security",
    icon: Shield,
  },
];

