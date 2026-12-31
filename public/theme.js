// Runs before the first paint, so the page doesn't flash in the wrong colours.
try{
    const { theme, board } = JSON.parse(localStorage.getItem("settings"));
    document.documentElement.style.colorScheme = theme;
    document.documentElement.dataset.board = board;
}catch{
    // Nothing saved: the defaults in the HTML stay.
}
