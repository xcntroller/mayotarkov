// The Ticket's earlier map source used synthetic IDs. Each reviewed link binds the current
// ID and wording to a location. Only a named legacy ID with verified wording supplies geometry.
// The chapter guide distinguishes the approach and intercom on Shoreline from the raid inside Terminal.
// https://escapefromtarkov.fandom.com/wiki/The_Ticket
// Patch 1.1.5.0 moved Prapor's camp after the community placement was recorded.
export const icebreakerPatch = 'https://steamcommunity.com/games/3932890/announcements/detail/712285688032135503';
export const ticketLocations = [
  ["67bc700fbbf2563b14c50abc", "Locate the camp of Prapor's people on Lighthouse", "Lighthouse"],
  ["68d9a1a4b21940c70508506e", "Find any clues about Prapor's people's intentions", "Lighthouse"],
  ["68dabd4ad16134208310ad64", "Talk to Lightkeeper", "Lighthouse"],
  ["692eb8a5997e309c890d4ac1", "Gain access to Lightkeeper", "Lighthouse", "the-ticket-opt-4", "Gain access to Lightkeeper"],
  ["67bc79ed0e70fe1ee20ca3eb", "Bring the found items to Lightkeeper", "Lighthouse", "the-ticket-main-29", "Deliver items to Lightkeeper"],
  ["67bc7aeb828af7a5f180b291", "Launch a yellow signal flare in front of ULTRA's main entrance on Interchange", "Interchange", "the-ticket-opt-9", "Launch yellow signal flare at ULTRA entrance on Interchange"],
  ["67bc7afbff2e9e386993ea66", "Eliminate any target in one raid on Interchange", "Interchange"],
  ["68dacb518adba673600f2536", "Talk to Lightkeeper", "Lighthouse"],
  ["68e1d036248463ac81787373", "Get the armored case from Lightkeeper", "Lighthouse"],
  ["67bc885febc1b9a2446146c2", "Obtain the experimental signal jammer", "The Lab", "the-ticket-main-7", "Obtain the experimental signal jammer"],
  ["690632405116d2a683efeac6", "Access Kruglov's office in The Lab", "The Lab"],
  ["68e3ef1765d7acb61e859da1", "Access Kruglov's apartment on Streets of Tarkov", "Streets of Tarkov"],
  ["67bdafe5be7a35664013f1ad", "Arrive at the entrance pathway to the port Terminal", "Shoreline"],
  ["68e6b9b1ecabcb4c973b2cf4", "Swipe the keycard at the intercom reader", "Shoreline"],
  ["69247e3953de0941eff6df58", "Eliminate PMC operatives on Interchange (in one raid)", "Interchange"],
  ["6924820dbf8cf5498b05dac2", "Eliminate PMC operatives on Shoreline (in one raid)", "Shoreline"],
  ["67bdf920f72ddfffed2b9b8d", "Arrive at the entrance pathway to the port Terminal", "Shoreline"],
  ["68efcc353316ee1b07b4b2ba", "Swipe the keycard at the intercom reader", "Shoreline"],
  ["67bdf90c8da8324b09e0c223", "Access the port Terminal", "Terminal"],
  ["68f7eadf2379685b4546303d", "Pass the security check", "Terminal"],
  ["6907a63ebec93c14a8a51212", "Retrieve the Secure container Alpha-1", "Terminal"],
  ["68f7eb1280b4d1114f1acb5e", "Escape from Tarkov", "Terminal"],
  ["68f7eb6f5e145413afa3ab19", "Locate the armory with the confiscated equipment", "Terminal"],
  ["68f7ebabf77d9bba8fd60fae", "Locate the exit leading to the Terminal loading zone", "Terminal"],
  ["68f7ec206cb96fcd5e730c2a", "Obtain the keycard to unlock the service passage", "Terminal"],
  ["68f7ebcab907501e487e44eb", "Unlock the service passage inside the seaport building", "Terminal"],
  ["68f7ed9e8ad566b5c5419f46", "Figure out how to reach the evacuation zone on the pier", "Terminal"],
  ["68f7ef835b65e040bc7a1317", "Obtain the key to the gate blocking the road to the pier", "Terminal"],
  ["68f7edbd3a999dffc6a47b09", "Locate the way into the fuel depot", "Terminal"],
  ["68f7ee1009c8143e31f2feaa", "Access the fuel depot", "Terminal"],
  ["68f7ed640efeca1d4e693371", "Access the Terminal loading zone", "Terminal"],
  ["68f7eeb4fc3c24f0eb31ab8f", "Locate the pumping station inside the fuel depot", "Terminal"],
  ["68f7ef09497ab3db747c4832", "Drain the water in the pumping station", "Terminal"],
  ["68f7ef9e854da39746cb452b", "Locate the exit leading to the pier", "Terminal"],
  ["6907abc1f29bc685319134b3", "Reach the evacuation area at the pier", "Terminal"],
  ["68f8babc010865c5d0e0ae19", "Figure out how to restore power to the pumping station", "Terminal"],
  ["68f8bac80d780029e9a1e4bb", "Obtain the diagram of the electrical panels", "Terminal"],
];

// Shipboard steps with no placement in the imported marker source.
// https://escapefromtarkov.fandom.com/wiki/Boreas
export const boreasLocations = [
  ["69bab5811e7544b19ccd5e90", "Break the chain on the door on the roof of the engine room using the SZ-1 charge", "Icebreaker"],
  ["69bab59e8e59c8f34c271c22", "Enter the icebreaker superstructure from the roof of the engine room", "Icebreaker"],
  ["69bab5cf10bf4e3de250480e", "Inspect the crew living quarters in the icebreaker superstructure", "Icebreaker"],
  ["69bab5d9a808cc922348458b", "Find a way to the upper decks of the icebreaker superstructure", "Icebreaker"],
  ["69bbfd92150877f45d94dbe1", "Locate and obtain the engine room keycard", "Icebreaker"],
  ["69bbfae89ce356593c0e2f45", "Break the chain on the door on the roof of the engine room using the SZ-1 charge", "Icebreaker"],
  ["69bbfae89ce356593c0e2f4f", "Use the correct access code", "Icebreaker"],
  ["69ca4bdb8d19de47752aaacb", "Access the upper levels of the icebreaker", "Icebreaker"],
  ["69bbfe4c4d7ec6c347262823", "Locate the entrance to the bridge", "Icebreaker"],
  ["69bbfe7abb85b612104189c4", "Locate an alternative path to the bridge", "Icebreaker"],
  ["69bc102d23d5c5d97d6bdf42", "Search the servers in compartment C-1", "Icebreaker"],
  ["69bc101598f575dac79155a7", "Search the area near the workstation in compartment C-1", "Icebreaker"],
  ["69bc101d3367f489d59e77ca", "Search the shelves in compartment C-1", "Icebreaker"],
  ["69ea74c990de7d2e5eb02907", "Inspect the upper decks of the icebreaker superstructure", "Icebreaker"],
  ["6a088c7a92e688af6eff80df", "Reach the upper decks", "Icebreaker"],
  ["69c15642d2d74180f90e78bb", "Eliminate any target on the icebreaker", "Icebreaker"],
  ["6a05e47ec8c57a62940cd74c", "Continue exploring the icebreaker", "Icebreaker"],
];

// These two source markers point to the lead or pickup. The recorded action happens in the trader menu.
export const traderMenuObjectives = [
  ["blue-fire", "68e79075869625375c90c382", "Talk to Mechanic about the EMP blast"],
  ["boreas", "69b2b143b6449f7050b302ed", "Hand over the AMG-10 fluid to Prapor"],
];

// The captured source profile supplied the PvE version of Fence's two assignments in every mode.
// Wiki records PvP co-op extracts in their place. Keep the published legacy IDs for those alternate
// journal entries until the primary producer publishes client IDs and a migration can be reviewed.
export const fenceAlternatives = [
  {
    pveObjective: '69247e3953de0941eff6df58', pveMap: 'Interchange',
    legacyId: 'wiki-the-ticket-1s27h1l', location: 'Friendship Bridge', pvpMap: 'Woods',
  },
  {
    pveObjective: '6924820dbf8cf5498b05dac2', pveMap: 'Shoreline',
    legacyId: 'wiki-the-ticket-1snh2j9', location: 'Scav Lands', pvpMap: 'Reserve',
  },
];
