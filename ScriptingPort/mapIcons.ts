import type { Point } from "./teleport"

const icons: Record<string, string> = {
  amusementPark: "ticket.fill", aquarium: "fish.fill", bakery: "birthday.cake.fill",
  brewery: "mug.fill", carRental: "car.fill", conventionCenter: "building.2.fill",
  fireStation: "flame.fill", foodMarket: "cart.fill", landmark: "building.columns.fill",
  marina: "sailboat.fill", movieTheater: "film.fill", musicVenue: "music.note",
  nightlife: "music.note", picnicArea: "basket.fill", spa: "leaf.fill", winery: "wineglass.fill",
  animalService: "pawprint.fill", airportTerminal: "airplane", automotiveDealership: "car.fill",
  automotiveRepair: "wrench.fill", baseball: "baseball.fill", basketball: "basketball.fill",
  beauty: "scissors", bowling: "figure.bowling", castle: "building.columns.fill",
  commercialVehicleDealership: "truck.box.fill", distillery: "wineglass.fill",
  fairground: "ticket.fill", fishing: "fish.fill", fortress: "building.columns.fill",
  golf: "figure.golf", goKart: "flag.checkered", hiking: "figure.hiking",
  informationBooth: "info.circle.fill", kayaking: "figure.rower",
  laundry: "washer.fill", mailbox: "envelope.fill", miniGolf: "figure.golf",
  motorbikeDealership: "motorcycle", nationalMonument: "building.columns.fill",
  planetarium: "sparkles", rangerStation: "tree.fill", restArea: "parkingsign.circle.fill",
  rockClimbing: "figure.climbing", rvPark: "parkingsign.circle.fill", scenicView: "binoculars.fill",
  skatePark: "figure.skating", skating: "figure.skating", skiing: "figure.skiing.downhill",
  soccer: "soccerball", surfing: "figure.surfing", swimming: "figure.pool.swim",
  tennis: "tennis.racket", ticketOffice: "ticket.fill", visitorCenter: "info.circle.fill",
  volleyball: "volleyball.fill",
  airport: "airplane", atm: "banknote", bank: "building.columns.fill", beach: "beach.umbrella.fill",
  cafe: "cup.and.saucer.fill", campground: "tent.fill", evCharger: "ev.charger.fill",
  fitnessCenter: "dumbbell.fill", gasStation: "fuelpump.fill", hospital: "cross.case.fill",
  hotel: "bed.double.fill", library: "books.vertical.fill", museum: "building.columns.fill",
  nationalPark: "tree.fill", park: "tree.fill", parking: "parkingsign.circle.fill",
  pharmacy: "pills.fill", police: "shield.fill", postOffice: "envelope.fill",
  publicTransport: "bus.fill", restaurant: "fork.knife", restroom: "toilet.fill",
  school: "graduationcap.fill", stadium: "sportscourt.fill", store: "bag.fill",
  theater: "theatermasks.fill", university: "graduationcap.fill", zoo: "pawprint.fill",
}

export function poiIcon(category?: string | null): string | undefined {
  if (!category) return
  const key = category.replace(/^MK(?:PointOfInterest|POI)Category/i, "").toLowerCase()
  return Object.entries(icons).find(([name]) => name.toLowerCase() === key)?.[1]
}

export function locationIcon(point?: Point): string {
  return point?.icon || "mappin.and.ellipse"
}

// Enrich the tapped coordinate only when MapKit identifies the same named POI there.
export async function matchingPlaceIcon(point: Point, names: (string | undefined)[], current: () => boolean) {
  const normalize = (name: string) => name.normalize("NFKC").replace(/\s+/g, "").toLowerCase()
  const queries = [...new Set(names.map(name => name?.trim()).filter((name): name is string => !!name))]
  for (const query of queries.slice(0, 2)) {
    if (!current()) return
    const items = await MapSearch.locate({
      query, resultTypes: ["pointOfInterest"],
      region: { center: { latitude: point.latitude, longitude: point.longitude }, span: { latitudeDelta: 0.002, longitudeDelta: 0.002 } },
    })
    if (!current()) return
    const matches = items.filter(item => item.name && normalize(item.name) === normalize(query) && item.distance(point) <= 40)
    if (matches.length !== 1) continue
    const icon = poiIcon(matches[0].pointOfInterestCategory)
    if (icon) return { name: matches[0].name!, icon }
  }
}
