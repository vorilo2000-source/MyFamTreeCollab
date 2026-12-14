// ======================= js/schema.js v0.2.1 =======================
// Wijziging v0.2.1: accepteer lege en historische arraywaarden voor relatievelden.
// Centrale datastructuur voor MyFamTreeCollab
// Beheert: schema velden, CSV parsing, header validatie en legacy migratie

(function(){ // self-executing functie voorkomt globale variabelen

'use strict'; // activeert strengere JS validatie

// ======================= SCHEMA INFO =======================

const SCHEMA_VERSION = "0.2.1"; // versie van datastructuur

const MAX_COLUMNS = 22; // maximale aantal kolommen toegestaan in CSV

// ======================= PERSOONSVELDEN (1–15) =======================
// deze velden hebben betekenis voor de applicatie

const FIELDS = [

"ID",               // uniek persoon ID
"Doopnaam",         // officiële naam
"Roepnaam",         // roepnaam
"Prefix",           // tussenvoegsel
"Achternaam",       // familienaam
"Geslacht",         // M / V / X
"Geboortedatum",    // yyyy-mm-dd
"Geboorteplaats",   // plaats geboorte
"Overlijdensdatum", // yyyy-mm-dd
"Overlijdensplaats",// plaats overlijden
"VaderID",          // verwijzing vader
"MoederID",         // verwijzing moeder
"PartnerID",        // meerdere partners met |
"Opmerkingen",      // vrije tekst
"PortretURL"         // Cloudinary foto URL; geen afbeelding downloaden bij tabelrendering

];

const CORE_FIELD_COUNT = 14; // Eerste 14 verplichte basisvelden; PortretURL is optionele kolom 15 voor oude CSV-compatibiliteit

// ======================= LEGACY HEADERS =======================
// oudere CSV structuren die automatisch gemigreerd worden

const LEGACY_HEADERS = [

[
"ID","Doopnaam","Roepnaam","Prefix","Achternaam","Geslacht",
"Geboortedatum","Geboorteplaats","Overlijdensdatum","Overlijdensplaats",
"VaderID","MoederID","PartnerID",
"Huwelijksdatum","Huwelijksplaats",
"Opmerkingen","Huisadressen","ContactInfo","URL"
]

];

// ======================= SPECIALE VELDEN =======================

const DATE_FIELDS = [

"Geboortedatum",    // geboortedatum moet datum parsing krijgen
"Overlijdensdatum"  // overlijdensdatum moet datum parsing krijgen

];

const GESLACHT_VALUES = {

nl:["M","V","X"],   // Nederlandse waarden
en:["M","F","X"]    // Engelse waarden

};

const DEFAULT_GESLACHT = "X"; // standaard waarde

// ======================= CSV HELPER =======================

// split CSV regel maar laat komma's binnen quotes intact
function splitCSV(line){

return line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/);

}

// verwijdert CSV quotes en escaped quotes
function cleanValue(value){

return (value || "")
.replace(/^"|"$/g,"") // verwijder begin en eind quotes
.replace(/""/g,'"'); // converteer dubbele quotes

}

// ======================= HEADER VALIDATIE =======================

// Controleer uitsluitend de 14 historische kernkolommen voor oude en nieuwe CSV's
function validateHeader(headerLine){

const header = splitCSV(headerLine).map(h=>cleanValue(h.trim()));

for(let i=0;i<CORE_FIELD_COUNT;i++) // valideer de originele 14 velden, ook wanneer PortretURL ontbreekt
if(header[i] !== FIELDS[i])
return false;

return true; // header is geldig

}

// ======================= HEADER TYPE DETECTIE =======================

function normalizeHeader(headerLine){

const header = splitCSV(headerLine).map(h=>cleanValue(h.trim()));

if(validateHeader(headerLine)) // check huidige schema
return {type:"current", header};

for(const legacy of LEGACY_HEADERS) // check legacy headers

if(header.join(",") === legacy.join(","))

return {type:"legacy", header};

return {type:"unknown", header};

}

// ======================= LEEG OBJECT =======================

function createEmptyPersoon(){

const obj = {}; // maak nieuw object

FIELDS.forEach(field => obj[field] = ""); // initialiseer velden

obj.Geslacht = DEFAULT_GESLACHT; // standaard geslacht

return obj;

}

// ======================= VALIDATIE =======================

function validatePerson(obj, lang="nl"){

if(!obj.ID) return false; // ID verplicht

if(!GESLACHT_VALUES[lang].includes(obj.Geslacht)) // geslacht check
return false;

return true;

}

// ======================= LEGACY MIGRATIE =======================

function migrateLegacyRow(values, header){

const obj = createEmptyPersoon(); // maak leeg schema object

FIELDS.forEach(field=>{ // loop door schema velden

const index = header.indexOf(field); // zoek positie in legacy header

if(index !== -1)
obj[field] = cleanValue(values[index]); // kopieer waarde

});

return obj;

}

// ======================= CSV → OBJECT =======================

function csvRowToObject(row, headerInfo){

const values = splitCSV(row); // split CSV regel

if(values.length > MAX_COLUMNS) // limiet controle
values.length = MAX_COLUMNS;

if(headerInfo.type === "legacy") // legacy structuur
return migrateLegacyRow(values, headerInfo.header);

const obj = createEmptyPersoon(); // maak nieuw object

FIELDS.forEach((field,i)=>{ // vul schema velden (inclusief optionele PortretURL)

let index = headerInfo && headerInfo.header ? headerInfo.header.indexOf(field) : i; // match op kolomnaam, ook bij oude bestanden
let value = index >= 0 ? cleanValue(values[index]) : ""; // ontbrekende optionele kolom wordt leeg // haal waarde op

if(DATE_FIELDS.includes(field) && value){ // datum parsing

const date = new Date(value);

obj[field] = isNaN(date) ? "" : date;

}
else{

obj[field] = value;

}

});

return obj;

}

// ======================= OBJECT → CSV =======================

function objectToCSVRow(obj){

return FIELDS.map(field=>{ // loop door schema velden

let value = obj[field] ?? "";

if(DATE_FIELDS.includes(field) && value instanceof Date)

value = value.toISOString().split("T")[0]; // datum formaat

return `"${String(value).replace(/"/g,'""')}"`; // CSV escape

}).join(",");

}

// ======================= PARTNER HELPERS =======================

function parsePartners(partnerField){ // Zet tekst en oudere arraywaarden om naar een lijst relatie-ID's.

if (partnerField == null || partnerField === '') return []; // Lege of ontbrekende relaties leveren geen ID's op.

const values = Array.isArray(partnerField) ? partnerField : String(partnerField).split('|'); // Ondersteun oude arrays én het officiële | tekstformaat.

return values.flatMap(value => String(value ?? '').split('|')) // Ondersteun ook eventueel | gescheiden waarden binnen een historische array.
.map(value => value.trim()) // Verwijder spaties rondom ieder ID.
.filter(Boolean); // Laat lege ID's weg.

}

function stringifyPartners(arr){

return arr.join("|");

}

// ======================= EXPORT =======================

window.StamboomSchema = {

version: SCHEMA_VERSION, // schema versie
fields: FIELDS, // kernvelden
coreFieldCount: CORE_FIELD_COUNT, // aantal schema velden
maxColumns: MAX_COLUMNS, // maximaal aantal CSV kolommen

validateHeader, // header validatie
normalizeHeader, // header type detectie

empty: createEmptyPersoon, // leeg object
validate: validatePerson, // basis validatie

fromCSV: csvRowToObject, // CSV → object
toCSV: objectToCSVRow, // object → CSV

parsePartners, // partner parser
stringifyPartners, // partner formatter

GESLACHT_VALUES // toegestane geslacht waarden

};

})(); // einde schema module
