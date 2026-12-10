import * as React from "react";
import type { ContextMenuItem } from "@/components/common/ContextMenu";
import { studioApi } from "@/services/tauri";
import { useStudioStore } from "@/stores/useStudioStore";
import type { RelationKind } from "@/types/studio";
import {
  buildCreateTableDdlFromDetails,
  buildTableInsertTemplate,
  quoteIdent,
} from "@/utils/sqlGenerators";

interface MenuTarget {
  x: number;
  y: number;
  connectionId: string;
  schema: string;
  name: string;
  kind: RelationKind;
}

export function useObjectContextMenu() {
  const { openTableTab, openSqlTab, selectExplorerObject, addLog } = useStudioStore();
  const [menu, setMenu] = React.useState<MenuTarget | null>(null);

  const openMenu = (
    e: React.MouseEvent,
    connectionId: string,
    schema: string,
    name: string,
    kind: RelationKind,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      connectionId,
      schema,
      name,
      kind,
    });
  };

  const closeMenu = () => setMenu(null);

  const items: ContextMenuItem[] = menu
    ? [
        {
          id: "browse",
          label: "Browse Data",
          onSelect: () => openTableTab(menu.connectionId, menu.schema, menu.name),
        },
        {
          id: "inspect",
          label: "Inspect Columns & Indexes",
          onSelect: () =>
            void selectExplorerObject(
              menu.connectionId,
              menu.schema,
              menu.name,
              menu.kind,
            ),
        },
        {
          id: "copy-name",
          label: "Copy Object Name",
          separatorBefore: true,
          onSelect: () => {
            void navigator.clipboard?.writeText(`${menu.schema}.${menu.name}`);
            addLog("info", `Copied ${menu.schema}.${menu.name}`);
          },
        },
        {
          id: "gen-select",
          label: "Generate SELECT SQL",
          separatorBefore: true,
          onSelect: () =>
            openSqlTab(
              `SELECT ${menu.name}`,
              `SELECT *\nFROM ${quoteIdent(menu.schema)}.${quoteIdent(menu.name)}\nLIMIT 200;\n`,
            ),
        },
        {
          id: "gen-insert",
          label: "Generate INSERT SQL",
          onSelect: () => {
            void studioApi
              .getTableDetails(menu.connectionId, menu.schema, menu.name)
              .then((details) => {
                openSqlTab(
                  `INSERT ${menu.name}`,
                  buildTableInsertTemplate(menu.schema, menu.name, details),
                );
              })
              .catch((err) =>
                addLog("error", `Failed to build INSERT SQL: ${String(err)}`),
              );
          },
        },
        {
          id: "gen-ddl",
          label: "Generate DDL (CREATE TABLE)",
          onSelect: () => {
            void studioApi
              .getTableDetails(menu.connectionId, menu.schema, menu.name)
              .then((details) => {
                openSqlTab(`DDL ${menu.name}`, buildCreateTableDdlFromDetails(details));
              })
              .catch((err) => addLog("error", `Failed to generate DDL: ${String(err)}`));
          },
        },
      ]
    : [];

  return { menu, items, openMenu, closeMenu };
}
