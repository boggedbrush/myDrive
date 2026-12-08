/** True while a dialog or an open menu sits on top of the page. */
export const overlayCovered = () =>
  !!document.querySelector(".ui-dialog-scrim, .ui-menu[data-visible='true']");
