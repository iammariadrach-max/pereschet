figma.showUI(__html__, { width: 380, height: 480 });

function sendSelection(): void {
  const frames = figma.currentPage.selection
    .filter((node): node is FrameNode => node.type === "FRAME")
    .map((frame) => ({
      id: frame.id,
      name: frame.name,
      textCount: frame.findAllWithCriteria({ types: ["TEXT"] }).length,
    }));

  figma.ui.postMessage({ type: "selection", frames });
}

figma.on("selectionchange", sendSelection);
figma.ui.onmessage = (message: unknown) => {
  if (
    message !== null &&
    typeof message === "object" &&
    "type" in message &&
    message.type === "refresh"
  ) {
    sendSelection();
  }
};
sendSelection();
