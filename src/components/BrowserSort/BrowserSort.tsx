/**
 * Sort preference helpers + Drive's "Name ↑" sort button (grid view section
 * header and mobile list header). Backed by the existing `filter.sortBy`
 * redux preference: alp_asc | alp_desc | date_asc | date_desc.
 */
import { useCallback } from "react";
import classNames from "classnames";
import { useAppDispatch, useAppSelector } from "../../hooks/store";
import { setSortBy } from "../../reducers/filter";
import { Icon, Menu, MenuDivider, MenuItem, MenuLabel, useMenu } from "../ui";

export type SortField = "name" | "modified";

export const useBrowserSort = () => {
  const sortBy = useAppSelector((state) => state.filter.sortBy);
  const dispatch = useAppDispatch();
  const field: SortField = sortBy.startsWith("alp") ? "name" : "modified";
  const ascending = sortBy.endsWith("asc");

  const setSort = useCallback(
    (nextField: SortField, nextAscending: boolean) => {
      const prefix = nextField === "name" ? "alp" : "date";
      dispatch(setSortBy(`${prefix}_${nextAscending ? "asc" : "desc"}`));
      // Same keys as Settings > Sorting, so the choice survives a reload.
      if (nextField === "name") window.localStorage.setItem("sort-name", "true");
      else window.localStorage.removeItem("sort-name");
      if (nextAscending) window.localStorage.setItem("order-asc", "true");
      else window.localStorage.removeItem("order-asc");
    },
    [dispatch]
  );

  /** Column-header behaviour: same column flips, new column gets its default. */
  const toggleField = useCallback(
    (nextField: SortField) => {
      if (nextField === field) setSort(field, !ascending);
      else setSort(nextField, nextField === "name");
    },
    [ascending, field, setSort]
  );

  return { sortBy, field, ascending, setSort, toggleField };
};

export const SortArrow = ({ ascending }: { ascending: boolean }) => (
  <Icon
    name={ascending ? "arrow-upward" : "arrow-downward"}
    size={18}
    className="browser-sort-arrow"
  />
);

export const BrowserSortButton = ({ className }: { className?: string }) => {
  const { field, ascending, setSort } = useBrowserSort();
  const menu = useMenu();
  const label = field === "name" ? "Name" : "Last modified";

  return (
    <span className={classNames("browser-sort", className)}>
      <button
        ref={menu.anchorRef}
        type="button"
        className="browser-sort__field"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
      >
        {label}
      </button>
      <button
        type="button"
        className="browser-sort__direction"
        aria-label={ascending ? "Sort direction: ascending" : "Sort direction: descending"}
        title={ascending ? "Ascending" : "Descending"}
        onClick={() => setSort(field, !ascending)}
      >
        <SortArrow ascending={ascending} />
      </button>
      <Menu {...menu.props} aria-label="Sort by" minWidth={220}>
        <MenuLabel>Sort by</MenuLabel>
        <MenuItem checked={field === "name"} onSelect={() => setSort("name", true)}>
          Name
        </MenuItem>
        <MenuItem
          checked={field === "modified"}
          onSelect={() => setSort("modified", false)}
        >
          Last modified
        </MenuItem>
        <MenuDivider />
        <MenuLabel>Sort direction</MenuLabel>
        <MenuItem checked={ascending} onSelect={() => setSort(field, true)}>
          {field === "name" ? "A to Z" : "Old to new"}
        </MenuItem>
        <MenuItem checked={!ascending} onSelect={() => setSort(field, false)}>
          {field === "name" ? "Z to A" : "New to old"}
        </MenuItem>
      </Menu>
    </span>
  );
};
