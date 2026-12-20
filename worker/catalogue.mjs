// Steam discovery entries promoted to comparison pages. Prices come from the regional API.
export function slugifyTitle(title) {
  return (
    String(title || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/Δ/g, 'delta')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'game'
  );
}

const games = [
  ["730", "Counter-Strike 2", 2023, "shooter", "942c04efaa5bc87afb6f2a97dbf17ac614c8a84d/header.jpg"],
  ["359550", "Tom Clancy's Rainbow Six Siege", 2015, "shooter", "7b611a3e72d5c1b57b9cc08c19ce79e1a79aba15/header_alt_assets_30.jpg"],
  ["2357570", "Overwatch", 2023, "shooter", "2e30fae166db03e4ca0ead19e03c02515d5b8001/header_alt_assets_24.jpg"],
  ["440", "Team Fortress 2", 2007, "shooter", "header.jpg"],
  ["2073850", "THE FINALS", 2023, "shooter", "f68c29ce93dd6eedf9d3c71c26a122e87a1c14c3/header.jpg"],
  ["594650", "Hunt: Showdown 1896", 2019, "shooter", "665448d307583ad87f115f9028d48f01fa8481d8/header_alt_assets_30.jpg"],
  ["311210", "Call of Duty: Black Ops III", 2015, "shooter", "header.jpg"],
  ["1217060", "Gunfire Reborn", 2021, "shooter", "0b6ae1e41c1723c125d3566f0e53eede888b420c/header.jpg"],
  ["2074920", "The First Descendant", 2024, "shooter", "1cbef62820645bee4ad429a71048d689ecb4558d/header.jpg"],
  ["493520", "GTFO", 2021, "shooter", "a90c1895f07c2ea0075f3295540701a17981a83a/header.jpg"],
  ["216150", "MapleStory", 2005, "rpg", "9c08427313c517368c4da57530fe59f552bd97b8/header.jpg"],
  ["39210", "FINAL FANTASY XIV Online", 2013, "rpg", "2e45b2f419d0beed57ba1ff1d80a13d31f947d54/header.jpg"],
  ["1286830", "STAR WARS: The Old Republic", 2011, "rpg", "header.jpg"],
  ["582660", "Black Desert", 2016, "rpg", "ee187dc9383b5c278a40e5888aa2f6ab7212d527/header_alt_assets_27.jpg"],
  ["1973530", "Limbus Company", 2023, "rpg", "header.jpg"],
  ["799960", "Wizard101", 2008, "rpg", "header.jpg"],
  ["1446780", "MONSTER HUNTER RISE", 2022, "rpg", "header.jpg"],
  ["1371980", "No Rest for the Wicked", 2024, "rpg", "9d2efe7754b0843dddbf7c495fe55ccc69e99b6c/header.jpg"],
  ["1527950", "Wartales", 2023, "rpg", "651ba0b6deb3c87de010e48c5459661095462cbd/header_alt_assets_11.jpg"],
  ["2622380", "ELDEN RING NIGHTREIGN", 2025, "rpg", "8ebc4260af27bc55ba8b88982fd7eb7f970d43c9/header.jpg"],
  ["1671210", "DELTARUNE", 2025, "rpg", "header.jpg"],
  ["333640", "Caves of Qud", 2024, "rpg", "aba27ae845d4aa6f9e7bee87fcac2e46f3fe1413/header.jpg"],
  ["1599340", "Lost Ark", 2022, "rpg", "header.jpg"],
  ["270880", "American Truck Simulator", 2016, "simulation", "8809b200b3ebdd7fbcdbfdbe6c8f91b2c0ce93df/header.jpg"],
  ["438100", "VRChat", 2017, "simulation", "header.jpg"],
  ["1190970", "House Flipper 2", 2023, "simulation", "acbf0f91bf304751429b34a1e8232157a961a449/header.jpg"],
  ["3058630", "Assetto Corsa EVO", 2025, "simulation", "d0101397e0b5139be9b2a43be5ce28981ee674c1/header_alt_assets_8.jpg"],
  ["286160", "Tabletop Simulator", 2015, "simulation", "9440aa739a2a10af88545750d10923f50ae34b22/header.jpg"],
  ["1167630", "Teardown", 2022, "simulation", "592fd402f333d5022f47691dbe49d26c9bae0c6c/header.jpg"],
  ["2456740", "inZOI", 2025, "simulation", "db7e09bed342057b3ae057d5a2fcfb94a37f0762/header.jpg"],
  ["570", "Dota 2", 2013, "strategy", "header.jpg"],
  ["2868840", "Slay the Spire 2", 2026, "strategy", "fb0ad136e9eaa4297a1ab3440d88ecb7209f44a2/header.jpg"],
  ["1449850", "Yu-Gi-Oh! Master Duel", 2022, "strategy", "cc22c3ceaa31b5fc073dd32d237acc65a9efde6d/header.jpg"],
  ["281990", "Stellaris", 2016, "strategy", "32c71374d9617534661fbfac0ac9fa6849f62215/header.jpg"],
  ["427520", "Factorio", 2020, "strategy", "2dca545120676172d4b6db984d210a7fdc387a1e/header.jpg"],
  ["394360", "Hearts of Iron IV", 2016, "strategy", "0625d1071bda69ff79a6b23f6e345031addfbc80/header.jpg"],
  ["1149460", "ICARUS", 2021, "survival", "a28c2bdd92b1f282815ad66a7beb41b175ae244c/header.jpg"],
  ["602960", "Barotrauma", 2023, "survival", "ab260d19b22c06a036d3c8ae7a82c1850e0b610e/header_alt_assets_23.jpg"],
  ["1203620", "Enshrouded", 2024, "survival", "8af4416eb10538ba60047c325789ded4c7f02681/header.jpg"],
  ["376210", "The Isle", 2015, "survival", "9ef54ada34bb8c171a77ca443ca914e2268ddf19/header.jpg"],
  ["251570", "7 Days to Die", 2024, "survival", "header.jpg"],
  ["108600", "Project Zomboid", 2013, "survival", "header.jpg"],
  ["1812450", "Bellwright", 2024, "survival", "c479dda6fcd1e9edf38fe18a02ca21aab153664e/header_alt_assets_3.jpg"],
  ["1326470", "Sons Of The Forest", 2024, "survival", "header.jpg"],
  ["2661300", "Grounded 2", 2025, "survival", "75319f2fdb61134e51d37337a1beb610f05225a3/header.jpg"],
  ["1384160", "GUILTY GEAR -STRIVE-", 2021, "fighting", "078c6f623ab033c4671a61c1f5391a1a915c7576/header.jpg"],
  ["1790600", "DRAGON BALL: Sparking! ZERO", 2024, "fighting", "header.jpg"],
  ["1372280", "MELTY BLOOD: TYPE LUMINA", 2021, "fighting", "90b97096069131a7891b9855efd1d0bf144c72b2/header.jpg"],
  ["454650", "DRAGON BALL XENOVERSE 2", 2016, "fighting", "header.jpg"],
  ["1372110", "JoJo's Bizarre Adventure: All-Star Battle R", 2022, "fighting", "header.jpg"],
  ["739630", "Phasmophobia", 2020, "horror", "dfe7779943983fee5396b02bae457295668f44ff/header_alt_assets_15.jpg"],
  ["3241660", "R.E.P.O.", 2025, "horror", "be0c8d662bb4c8749736fd8fe336bc5d27bb3618/header_alt_assets_3.jpg"],
  ["239140", "Dying Light", 2015, "horror", "2f76ff4a0212ecf8d7a2096f91cd2a0e9235e3ee/header.jpg"],
  ["3527290", "PEAK", 2025, "adventure", "1844964d7a353e50eb3cc979ea922729d8c1b0ad/header.jpg"],
  ["787480", "Phoenix Wright: Ace Attorney Trilogy", 2019, "adventure", "header.jpg"],
  ["420530", "OneShot", 2016, "adventure", "header.jpg"],
  ["236390", "War Thunder", 2013, "action", "cbe7a72e9f1e416e9f433a8fba7ca6625831047f/header.jpg"],
  ["1407200", "World of Tanks", 2010, "action", "d7ebe4d7dfb1fe42c7eb4ded656356199dd4ac82/header.jpg"],
  ["1874880", "Arma Reforger", 2023, "action", "header.jpg"],
];

export const additions = games.map(([steamAppId, title, year, genre, art]) => ({
  steamAppId, title, year, art, slug: slugifyTitle(title),
  tags: [genre, String(year)], stores: ['steam'],
}));
