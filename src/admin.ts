import { defineAdminPlugin } from "@openrin/plugin-kernel/admin";
import { Library } from "lucide-vue-next";
import { loadMediaShelfAdminLocale } from "./i18n/admin-async.ts";

export const mediaShelfAdminPlugin = defineAdminPlugin({
  id: "media-shelf",
  inject: ["admin"],
  apply(ctx) {
    const admin = ctx.require("admin");
    ctx.onDispose(admin.addLocaleLoader(loadMediaShelfAdminLocale));
    ctx.onDispose(
      admin.addRoute({
        path: "/shelf",
        name: "media-shelf",
        component: () => import("./admin/ShelfPage.vue"),
        meta: {
          titleKey: "mediaShelf.nav",
          permission: "site:manage",
          skeleton: "list",
          featureId: "media-shelf",
        },
      }),
    );
    ctx.onDispose(
      admin.addNavItem({
        id: "media-shelf",
        labelKey: "mediaShelf.nav",
        to: "/shelf",
        icon: Library,
        section: "content",
        order: 45,
        permission: "site:manage",
        featureId: "media-shelf",
      }),
    );
  },
});

export default mediaShelfAdminPlugin;
