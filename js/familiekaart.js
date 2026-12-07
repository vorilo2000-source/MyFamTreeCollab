/* ======================= js/familiekaart.js v1.0.4 =======================
 * Familiekaart: vier generaties vanaf gekozen startpersoon, compacte kaarten en minimale persoonsinvoer.
 * Hergebruikt: StamboomStorage, genereerCode, StamboomSchema, liveSearch en ShareModule.
 * Behoudt: VaderID, MoederID, PartnerID en publicatiestatus, zonder nieuw opslagschema.
 * LET OP: stamboom delen is niet hetzelfde als een geregistreerde persoonskoppeling tussen stambomen.
 * ====================================================================== */
(function () { // Isoleer alle hulpfuncties zodat de bestaande scripts geen conflicten krijgen.
    'use strict'; // Detecteer onbedoelde variabelen en andere JavaScript-fouten.

    /* ======================= DOM EN PAGINASTATUS ======================= */
    const $ = id => document.getElementById(id); // Zoek de elementen van uitsluitend deze pagina.
    const viewport = $('fk-viewport'); // Scrollbare oppervlakte van de familiekaart.
    const diagram = $('fk-diagram'); // Container waarin de kaart opnieuw opgebouwd wordt.
    const search = $('searchPerson'); // Bestaand type zoekveld voor de standaard LiveSearch-module.
    const dialog = $('fk-dialog'); // Invoervenster voor het toevoegen van een nieuw familielid.
    const status = $('fk-status'); // Toont uitsluitend gebruikersgerichte meldingen.
    const collapsed = new Set(); // Bewaart welke familietakken tijdelijk dichtgeklapt zijn.
    const MAX_GENERATIONS = 4; // Generatie 1 is de startpersoon, daarna nog drie niveaus.
    const MAX_RENDERED = 550; // Voorkom vastlopen door foutieve of enorm grote stamboomgegevens.
    let selectedId = ''; // Interne ID van de persoon die bovenaan staat.
    let addingToId = ''; // Interne ID van de persoon waarbij het plusteken is aangeklikt.
    let allPeople = []; // Volledige dataset; nooit gefilterd terugschrijven naar Storage.
    let visiblePeople = []; // Alleen personen die deze gebruiker visueel mag zien.
    let role = 'unknown'; // Wordt onafhankelijk van het accounttype per stamboom bepaald.
    let canEdit = false; // Alleen lokale eigenaar, cloud-Owner en cloud-Editor mogen toevoegen.
    let zoom = 1; // Start altijd op 100% zodat de breedte voorspelbaar blijft.
    let rendered = 0; // Houd het maximale aantal gerenderde personen bij.

    /* ======================= BESTAANDE MODULES HERGEBRUIKEN ======================= */
    const safe = value => value == null ? '' : String(value).trim(); // Normaliseer ID's en invoer.
    const parseIds = value => window.StamboomSchema.parsePartners(value || ''); // Lees meerwaardige relaties volgens schema.
    const byId = new Map(); // Snelle opzoektabel van zichtbare personen.
    const allById = new Map(); // Snelle opzoektabel inclusief ongepubliceerde personen.
    const displayName = person => [safe(person.Roepnaam), safe(person.Prefix), safe(person.Achternaam)].filter(Boolean).join(' '); // Toon alleen de naam.
    const isShown = person => role === 'owner' || role === 'local' || person.published !== false; // Bestaande publicatieafspraak.

    function setStatus(message) { // Geef expliciete feedback bij selectie en opslaan.
        status.textContent = message; // Gebruik textContent om gebruikersgegevens veilig weer te geven.
    }

    function reloadData() { // Lees na iedere toevoeging opnieuw uit de bestaande opslag.
        allPeople = window.StamboomStorage.get() || []; // Gebruik altijd de ongewijzigde volledige bron.
        visiblePeople = allPeople.filter(isShown); // Filter alleen voor weergave; schrijf deze lijst nooit terug.
        byId.clear(); // Verwijder verouderde verwijzingen.
        allById.clear(); // Verwijder verouderde volledige dataset-verwijzingen.
        visiblePeople.forEach(person => byId.set(safe(person.ID), person)); // Indexeer zichtbare personen.
        allPeople.forEach(person => allById.set(safe(person.ID), person)); // Indexeer alle personen voor betrouwbare ID-controle.
    }

    async function determineRole() { // Verifieer rol en bewerkrechten voordat knoppen verschijnen.
        const treeId = window.StamboomStorage.getActiveTreeId(); // Lees de actieve cloudstamboom.
        role = 'unknown'; // Bij fout of ontbrekende rol blijft bewerken geblokkeerd.
        canEdit = false; // Verleen geen schrijfrechten bij onbekende cloudrol.
        if (!treeId) { // Zonder cloud-ID geldt de bestaande lokale opslagmodus.
            role = 'local'; // Lokale persoondata is niet gekoppeld aan een gedeelde cloudstamboom.
            canEdit = true; // StamboomStorage.add controleert daarnaast altijd de accountlimiet.
            return; // Cloudcontrole is voor deze lokale stamboom niet nodig.
        }
        if (!window.ShareModule || !window.AuthModule) return; // Zonder rolmodule niet automatisch editrechten geven.
        try { // Cloudrol kan door netwerk- of sessiefouten onbekend zijn.
            const result = await window.ShareModule.getMyRoleForTree(treeId); // Bestaande stamboomrol opvragen.
            if (result && !result.error && ['owner', 'editor', 'viewer'].includes(result.rol)) { // Alleen bekende rollen accepteren.
                role = result.rol; // Bewaar de feitelijk teruggegeven rol.
                canEdit = role === 'owner' || role === 'editor'; // Viewers kunnen alleen kijken.
            }
        } catch (error) { // Beperk gevolgen van een mislukte rolcontrole.
            console.warn('[Familiekaart] Rolcontrole mislukt:', error); // Informatie voor ontwikkelaars.
        }
    }

    /* ======================= RELATIES EN SORTERING ======================= */
    function partnersOf(person) { // Zoek links zowel vanuit de persoon als vanuit partnerrecords.
        const id = safe(person.ID); // Normaliseer de eigen ID.
        const ids = new Set(parseIds(person.PartnerID)); // Neem rechtstreekse partner-ID's over.
        visiblePeople.forEach(other => { // Controleer ook bestaande omgekeerde partnerkoppelingen.
            if (parseIds(other.PartnerID).includes(id)) ids.add(safe(other.ID)); // Partners met een verwijzing terug.
        });
        ids.delete(id); // Een persoon kan niet zijn of haar eigen partner zijn.
        return [...ids].map(pid => byId.get(pid)).filter(Boolean); // Verberg ongepubliceerde partners voor niet-eigenaars.
    }

    function childrenOf(person) { // Zoek alle kinderen die deze persoon als ouder registreren.
        const id = safe(person.ID); // De ouder-ID blijft intern behouden.
        return visiblePeople.filter(child => { // Filter nooit in de oorspronkelijke opslagarray.
            if (safe(child.ID) === id) return false; // Sluit foutieve zelfrelaties uit.
            return parseIds(child.VaderID).includes(id) || parseIds(child.MoederID).includes(id); // Meerwaardige ouderrelaties.
        }).sort((a, b) => { // Houd kinderen consequent op geboortevolgorde.
            const dateA = safe(a.Geboortedatum) || '9999'; // Onbekende datum achteraan.
            const dateB = safe(b.Geboortedatum) || '9999'; // Onbekende datum achteraan.
            return dateA.localeCompare(dateB) || displayName(a).localeCompare(displayName(b), 'nl'); // Naam als tweede sortering.
        });
    }

    function birthText(person) { // Zet de opgeslagen datum naar een compacte regel om.
        const raw = safe(person.Geboortedatum); // Onbewerkte waarde blijft in Storage behouden.
        if (!raw) return ''; // Geen datum: geen lege datumregel tonen.
        const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw); // Alleen volledige ISO-datum formatteren.
        if (!parts) return raw; // Andere historische notaties letterlijk behouden.
        const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])); // Datum zonder UTC-tijdzone opbouwen.
        return Number.isNaN(date.getTime()) ? raw : date.toLocaleDateString('nl-NL', {day:'2-digit', month:'short', year:'numeric'}); // Datum leesbaar tonen.
    }

    /* ======================= COMPACTE PERSOONSKAARTEN ======================= */
    function button(symbol, title, action) { // Maak een echte, toegankelijk bedienbare knop.
        const element = document.createElement('button'); // Geen onveilige HTML-string gebruiken.
        element.type = 'button'; // Voorkom onbedoeld formuliergedrag.
        element.textContent = symbol; // Gebruik een beknopt symbool.
        element.title = title; // Geef uitleg bij hover.
        element.setAttribute('aria-label', title); // Maak de knop herkenbaar voor schermlezers.
        element.addEventListener('click', action); // Koppel één duidelijk afgebakende actie.
        return element; // Voeg de knop later aan de persoonskaart toe.
    }

    /* ======================= ZES PERSOONSKAART-ACTIES ======================= */
    const iconPaths = { // Hergebruik compacte Lucide-vormen zonder extra bibliotheek.
        up: ['M12 19V5', 'm5 12 7-7 7 7'], // Eén generatie omhoog naar beschikbare vader, anders moeder.
        plus: ['M12 5v14', 'M5 12h14'], // Plusteken voor toevoegen.
        chevronDown: ['m6 9 6 6 6-6'], // Pijltje voor uitklappen.
        chevronRight: ['m9 18 6-6-6-6'], // Pijltje voor inklappen.
        pencil: ['M12 20h9', 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z'], // Pen voor Manager.
        calendar: ['M8 2v4', 'M16 2v4', 'M3 10h18', 'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z', 'M8 14h.01', 'M12 14h.01', 'M16 14h.01', 'M8 18h.01', 'M12 18h.01'], // Kalender voor Event View.
        calendarPen: ['M8 2v4', 'M16 2v4', 'M3 10h18', 'M5 4h14a2 2 0 0 1 2 2v7', 'M5 4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h7', 'm16 20 5-5-3-3-5 5-.5 3.5Z'], // Kalender met pen voor Event Management.
        link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'] // Koppeling tussen stambomen.
    }; // Sluit pictogramdefinities af.

    function addIcon(element, iconName) { // Geef elk pictogram dezelfde maat en lijnstijl.
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); // Maak toegankelijk SVG-element.
        svg.setAttribute('viewBox', '0 0 24 24'); // Standaard Lucide-coördinaten.
        svg.setAttribute('width', '17'); // Houd zes knoppen op één rij.
        svg.setAttribute('height', '17'); // Houd een vaste pictogramhoogte.
        svg.setAttribute('fill', 'none'); // Gebruik alleen contourlijnen.
        svg.setAttribute('stroke', 'currentColor'); // Volg bestaande knopkleur.
        svg.setAttribute('stroke-width', '2'); // Maak de lijnen duidelijk zichtbaar.
        svg.setAttribute('stroke-linecap', 'round'); // Gebruik afgeronde uiteinden.
        svg.setAttribute('stroke-linejoin', 'round'); // Gebruik afgeronde verbindingen.
        svg.setAttribute('aria-hidden', 'true'); // De knop bevat zelf de toegankelijke naam.
        iconPaths[iconName].forEach(shape => { // Verwerk alle lijnpaden van dit pictogram.
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); // Maak één contour.
            path.setAttribute('d', shape); // Gebruik de vaste, niet-gebruikersgestuurde SVG-vorm.
            svg.appendChild(path); // Voeg de contour toe.
        }); // Sluit de padlus af.
        element.appendChild(svg); // Voeg icoon aan de knop toe.
    } // Sluit addIcon af.

    /* ======================= LEGENDA EN GENERATIE OMHOOG ======================= */
    function findPreferredParent() { // Zoek voor de primaire persoon eerst een zichtbare vader, anders een zichtbare moeder.
        const person = byId.get(selectedId); // Alleen de gekozen primaire persoon heeft een hogere generatie.
        if (!person) return null; // Zonder primaire persoon is de knop niet beschikbaar.
        const father = parseIds(person.VaderID).map(id => byId.get(safe(id))).find(Boolean); // Eerste beschikbare vader volgens opgeslagen volgorde.
        if (father) return father; // Vader heeft voorrang zoals afgesproken.
        return parseIds(person.MoederID).map(id => byId.get(safe(id))).find(Boolean) || null; // Anders de eerste beschikbare moeder.
    } // Einde voorkeursouder.

    function updateParentButton() { // Schakel de omhoogknop alleen in als een zichtbare ouder beschikbaar is.
        const control = $('fk-parent-up'); // Vaste knop naast de bestaande zoekfunctie.
        if (!control) return; // Voorkom problemen bij gedeeltelijk bijgewerkte HTML.
        const parent = findPreferredParent(); // Bepaal de toegestane navigatiebestemming.
        control.disabled = !parent; // Zonder ouder geen ongeldige selectie.
        control.title = parent ? 'Eén generatie omhoog naar ' + displayName(parent) : 'Geen zichtbare vader of moeder beschikbaar'; // Context bij hover.
        control.setAttribute('aria-label', control.title); // Zelfde uitleg voor schermlezers.
    } // Einde knopstatus.

    function selectParent() { // Maak de gekozen ouder de nieuwe primaire persoon.
        const parent = findPreferredParent(); // Herbereken bij klik om verouderde verwijzingen te vermijden.
        if (!parent) return; // Geen actie wanneer beide ouders ontbreken of verborgen zijn.
        selectedId = safe(parent.ID); // Stel ouder in als primaire persoon.
        collapsed.clear(); // Toon de takken van de nieuwe hoofdselectie.
        render(); // Teken de boom opnieuw.
        setStatus('Eén generatie omhoog: ' + displayName(parent)); // Bevestig welke ouder is geselecteerd.
    } // Einde generatienavigatie.

    function buildLegend() { // Teken de iconenlegenda met exact dezelfde iconen als de persoonskaarten.
        const legend = $('fk-legend-items'); // Bestaand legenda-element boven de grafische boom.
        if (!legend) return; // Sla over als het HTML-bestand nog niet is bijgewerkt.
        const entries = [ // Zeven iconen met hun werkelijke functie en volgorde.
            ['plus', 'Familielid toevoegen'], // Persoon aanmaken via bestaande Storage.
            ['chevronDown', 'Nakomelingen open/dicht'], // Uitklappen en inklappen.
            ['pencil', 'Persoon bewerken in Manager'], // In de tabelmanager aanvullen.
            ['calendar', 'Event View'], // Gebeurtenissen bekijken.
            ['calendarPen', 'Event Management'], // Gebeurtenissen beheren.
            ['link', 'Andere stamboom (alleen bij koppeling)'], // Zonder koppeling blijft symbool uitgeschakeld.
            ['up', 'Eén generatie omhoog: vader, anders moeder'] // Navigatieknop boven de kaart.
        ]; // Sluit legenda-definities af.
        legend.replaceChildren(); // Vermijd dubbele legendaregels na herinitialisatie.
        entries.forEach(([iconName, label]) => { // Maak per symbool één compacte legendaregel.
            const item = document.createElement('span'); // Semantisch label in de legenda.
            item.className = 'fk-legend-item'; // Aparte stijlen zonder invloed op kaarten.
            addIcon(item, iconName); // Teken hetzelfde SVG als de actieknop.
            const text = document.createElement('span'); // Beschrijving naast het icoon.
            text.textContent = label; // Tekst veilig toevoegen.
            item.appendChild(text); // Icoon en beschrijving combineren.
            legend.appendChild(item); // Toon icoon boven de Familiekaart.
        }); // Einde legenda-items.
        const parentButton = $('fk-parent-up'); // Bereid de omhoogknop voor.
        if (parentButton) { parentButton.textContent = ''; addIcon(parentButton, 'up'); } // Vervang zichtbare fallback-pijl pas na succesvolle SVG-opbouw.
    } // Einde legenda-opbouw.

    function cardAction(iconName, title, action, enabled = true) { // Maak een onafhankelijke actieknop.
        const element = document.createElement('button'); // Een echte knop binnen de kaart.
        element.type = 'button'; // Vermijd onbedoeld submitgedrag.
        element.className = 'fk-action'; // Gebruik één vaste knopstijl.
        element.title = title; // Beschrijving bij aanwijzen.
        element.setAttribute('aria-label', title); // Beschrijving voor schermlezers.
        element.disabled = !enabled; // Toon onbeschikbare functies uitgeschakeld.
        addIcon(element, iconName); // Teken het afgesproken symbool.
        element.addEventListener('click', event => { // Koppel actie aan precies deze knop.
            event.stopPropagation(); // Selecteer niet tegelijk de primaire persoon.
            if (enabled && action) action(); // Voer uitsluitend de toegestane actie uit.
        }); // Sluit clickhandler af.
        return element; // Voeg de knop later in de afgesproken volgorde toe.
    } // Sluit cardAction af.

    function openPersonPage(path, person) { // Open een bestaande pagina met deze persoon geselecteerd.
        const url = new URL(path, window.location.origin); // Bouw een interne website-URL.
        url.searchParams.set('persoon', safe(person.ID)); // Geef alleen de canonieke persoons-ID door.
        window.location.assign(url.pathname + url.search); // Navigeer zonder nieuwe sessie of opslag.
    } // Sluit de navigatiefunctie af.

    function portrait(person) { // Gebruik de bestaande Cloudinary-URL uit het persoonsrecord.
        const url = safe(person.PortretURL); // Lees alleen de bestaande, expliciete foto-URL.
        const fallback = document.createElement('span'); // Buste wanneer er geen portret is.
        fallback.className = 'fk-portrait'; // Dezelfde ruimte als bij een echte foto.
        fallback.textContent = '👤'; // Neutrale buste.
        if (!/^https?:\/\//i.test(url)) return fallback; // Accepteer alleen HTTP(S)-afbeeldingen.
        const img = document.createElement('img'); // Laad de bestaande foto lui.
        img.className = 'fk-portrait'; // Portret past precies binnen kaart.
        img.alt = 'Portret van ' + displayName(person); // Toegankelijke afbeeldingsbeschrijving.
        img.loading = 'lazy'; // Bespaar onnodige afbeeldingsverzoeken.
        img.referrerPolicy = 'no-referrer'; // Deel geen paginapad met de externe bron.
        img.addEventListener('error', () => img.replaceWith(fallback), {once:true}); // Toon buste bij ontbrekende foto.
        img.src = url; // Laat de browser de afbeelding ophalen.
        return img; // Voeg de afbeelding aan de kaart toe.
    }

    function makeCard(person, isRoot, isPartner, depth) { // Bouw kaart zonder zichtbaar persoons-ID.
        const card = document.createElement('div'); // Kaartcontainer voor naam en datum.
        card.className = 'fk-card' + (isRoot ? ' fk-root' : '') + (isPartner ? ' fk-partner' : ''); // Gebruik rolafhankelijke styling.
        card.dataset.id = safe(person.ID); // Bewaar de ID uitsluitend voor interne acties.
        card.tabIndex = 0; // Hele kaart wordt klikbaar en met toetsenbord bereikbaar.
        card.setAttribute('role', 'button'); // Maak duidelijk dat de kaart een selecteeractie heeft.
        card.setAttribute('aria-label', 'Maak ' + (displayName(person) || 'deze persoon') + ' de primaire persoon');
        const selectAsPrimary = () => { // Gebruik de aangeklikte kaart als nieuw middelpunt van de Familiekaart.
            selectedId = safe(person.ID); // Deze persoon wordt de primaire persoon.
            collapsed.clear(); // Begin opnieuw met open takken voor de nieuwe focus.
            render(); // Teken de Familiekaart opnieuw rond deze persoon.
            setStatus('Primaire persoon: ' + (displayName(person) || '(naam onbekend)')); // Duidelijke bevestiging.
        };
        card.addEventListener('click', event => { // Alleen de kaart zelf mag de primaire selectie wijzigen.
            if (event.target.closest('.fk-actions')) return; // Actieknoppen behouden hun eigen functie.
            selectAsPrimary(); // Maak de aangeklikte persoon primair.
        });
        card.addEventListener('keydown', event => { // Ondersteun Enter en spatie op de kaart zelf.
            if (event.target !== card) return; // Toetsen op actieknoppen mogen de primaire persoon niet wijzigen.
            if (event.key !== 'Enter' && event.key !== ' ') return; // Andere toetsen negeren.
            event.preventDefault(); // Voorkom scrollen met spatie.
            selectAsPrimary(); // Toetsenbordselectie gedraagt zich gelijk aan klikken.
        });
        card.appendChild(portrait(person)); // Toon het portret links.
        const details = document.createElement('div'); // Tekstgebied naast het portret.
        details.className = 'fk-details'; // Voorkom dat lange namen de lay-out breken.
        const name = document.createElement('div'); // Naam vormt de eerste zichtbare regel.
        name.className = 'fk-name'; // Constante compactheid van de naamregel.
        name.textContent = displayName(person) || '(naam onbekend)'; // Geen code vóór de naam.
        details.appendChild(name); // Voeg naam aan persoonskaart toe.
        if (birthText(person)) { // Alleen een geboorteregel wanneer data beschikbaar is.
            const date = document.createElement('div'); // Maak de tweede tekstregel.
            date.className = 'fk-date'; // Subtiel datumonderschrift.
            date.textContent = birthText(person); // Toon uitsluitend geboortedatum.
            details.appendChild(date); // Voeg geboortedatum toe.
        }
        card.appendChild(details); // Maak de compacte persoonskaart compleet.
        const actions = document.createElement('div'); // Plaats precies zes symbolen onderaan in de kaart.
        actions.className = 'fk-actions'; // Gebruik de bestaande actiebalk.
        actions.appendChild(cardAction('plus', 'Familielid toevoegen', () => openAdd(person), canEdit)); // 1: toevoegen, alleen bij bewerkrecht.
        const hasChildren = childrenOf(person).length > 0 && depth < MAX_GENERATIONS; // Controleer of de tak kan uitklappen.
        actions.appendChild(cardAction(collapsed.has(safe(person.ID)) ? 'chevronRight' : 'chevronDown', 'Nakomelingen tonen of verbergen', () => { // 2: tak openen/sluiten.
            if (collapsed.has(safe(person.ID))) collapsed.delete(safe(person.ID)); else collapsed.add(safe(person.ID)); // Schakel takstatus om.
            render(); // Teken de bijgewerkte tak.
        }, hasChildren)); // Laat de knop bij ontbreken van kinderen uitgeschakeld staan.
        actions.appendChild(cardAction('pencil', 'Persoon bewerken in Manager', () => openPersonPage('/MyFamTreeCollab/stamboom/manage.html', person), canEdit)); // 3: Manager.
        actions.appendChild(cardAction('calendar', 'Event View voor deze persoon', () => openPersonPage('/MyFamTreeCollab/events/eventTimeline.html', person))); // 4: Event View.
        actions.appendChild(cardAction('calendarPen', 'Event Management voor deze persoon', () => openPersonPage('/MyFamTreeCollab/events/eventsmanager.html', person), canEdit)); // 5: Event Management.
        actions.appendChild(cardAction('link', 'Geen geregistreerde persoonskoppeling naar een andere stamboom', null, false)); // 6: link als laatste, totdat een echte persoonskoppeling bestaat.
        card.appendChild(actions); // Toon alle zes iconen in de afgesproken volgorde.
        return card; // Geef het complete kaartelement terug.
    }

    /* ======================= GENERATIEBOOM BOUWEN ======================= */
    function branch(person, depth, ancestors, isRoot) { // Bouw één boomtak inclusief personen en partners.
        if (rendered >= MAX_RENDERED || ancestors.has(safe(person.ID))) return null; // Beperk te grote en cyclische data.
        rendered += 1; // Tel dit zichtbare persoonsrecord mee.
        const li = document.createElement('li'); // Een familievertakking binnen het generatie-overzicht.
        const unit = document.createElement('div'); // Personen uit hetzelfde partnerverband naast elkaar.
        unit.className = 'fk-unit'; // Flexibele rij voor hoofdpersoon en partners.
        unit.appendChild(makeCard(person, isRoot, false, depth)); // De geselecteerde persoon eerst.
        const seen = new Set(ancestors); // Bewaar de geschiedenis van deze tak.
        seen.add(safe(person.ID)); // Voorkom dat de persoon opnieuw in eigen afstamming voorkomt.
        partnersOf(person).filter(partner => !seen.has(safe(partner.ID))).forEach(partner => { // Tonen van gekoppelde partners.
            if (rendered >= MAX_RENDERED) return; // Voorkom bovenmatig aantal kaarten.
            rendered += 1; // Partner telt als afzonderlijke kaart.
            unit.appendChild(makeCard(partner, false, true, depth)); // Partner zonder eigen extra generatie.
        });
        li.appendChild(unit); // Zet persoon en partner(s) boven de onderliggende kinderen.
        if (depth < MAX_GENERATIONS && !collapsed.has(safe(person.ID))) { // Stop standaard na vier generaties.
            const children = childrenOf(person).filter(child => !seen.has(safe(child.ID))); // Alleen echte, nog niet bezochte nakomelingen.
            if (children.length) { // Voeg alleen connectoren toe als kinderen bestaan.
                const ul = document.createElement('ul'); // Kinderen komen horizontaal op de volgende rij.
                children.forEach(child => { // Behoud geboortevolgorde van de kinderen.
                    const childBranch = branch(child, depth + 1, seen, false); // Recursief één generatie dieper.
                    if (childBranch) ul.appendChild(childBranch); // Voeg een geldige kindertak toe.
                });
                if (ul.children.length) li.appendChild(ul); // Toon connectoren voor de werkelijk gevonden kinderen.
            }
        }
        return li; // Geef de volledige boomtak terug.
    }

    function render() { // Teken de actuele startpersoon en drie generaties nakomelingen.
        diagram.replaceChildren(); // Verwijder alleen elementen van deze grafische pagina.
        rendered = 0; // Begin opnieuw met de veiligheidslimiet.
        updateParentButton(); // Werk de knop voor een generatie omhoog bij na iedere selectie.
        const root = byId.get(selectedId); // Zoek de hoofdpersoon in de zichtbare dataset.
        if (!root) { // Er is nog geen startpersoon geselecteerd.
            setStatus(visiblePeople.length ? 'Selecteer een startpersoon via de zoekfunctie.' : 'Geen zichtbare personen in deze stamboom.'); // Duidelijke lege staat.
            return; // Zonder startpersoon geen boom tekenen.
        }
        const ul = document.createElement('ul'); // Maak de bovenste generatielaag.
        ul.className = 'fk-tree'; // Gebruik eigen familiekaart-CSS.
        const rootBranch = branch(root, 1, new Set(), true); // Generatie 1: gekozen persoon.
        if (rootBranch) ul.appendChild(rootBranch); // Voeg de stam toe.
        diagram.appendChild(ul); // Toon de complete boom.
        setStatus('Startpersoon: ' + displayName(root) + ' · maximaal vier generaties · ' + rendered + ' kaarten weergegeven.'); // Meld huidige selectie.
    }

    /* ======================= TOEVOEGEN MET MINIMALE INVOER ======================= */
    function openAdd(person) { // Open uitsluitend het bestaande compacte invoervenster.
        if (!canEdit) return; // Verwijder schrijfpad voor viewers.
        addingToId = safe(person.ID); // Bewaar aan wie de nieuwe persoon gekoppeld wordt.
        $('fk-parent-label').textContent = 'Bij: ' + displayName(person); // Geen code in het formulier tonen.
        $('fk-first').value = ''; // Wis gegevens van vorige toevoeging.
        $('fk-last').value = ''; // Wis oude achternaam.
        $('fk-birth').value = ''; // Nieuwe geboortedatum is optioneel.
        $('fk-relation').value = 'kind'; // Standaard een kind toevoegen.
        $('fk-parent-role').value = safe(person.Geslacht).toUpperCase() === 'V' || safe(person.Geslacht).toUpperCase() === 'F' ? 'moeder' : 'vader'; // Gebruik het bekende geslacht alleen als voorstel.
        refreshParentRole(); // Toon keuze bij kind, verberg bij andere relatie.
        dialog.showModal(); // Native popup boven de Familiekaart.
        $('fk-first').focus(); // Cursor direct in eerste veld plaatsen.
    }

    function refreshParentRole() { // Laat de expliciete vader/moederkeuze alleen voor kinderen zien.
        $('fk-parent-role-wrap').hidden = $('fk-relation').value !== 'kind'; // Onbekend geslacht wordt nooit stilzwijgend afgeleid.
    }

    function appendId(existing, newId) { // Voeg een ID veilig toe aan een bestaand meervoudig relatieveld.
        const values = parseIds(existing); // Gebruik het centrale schema voor de | notatie.
        if (!values.includes(newId)) values.push(newId); // Voorkom dubbele koppelingen.
        return values.join('|'); // Schrijf terug in bestaand opslagformaat.
    }

    async function savePerson(event) { // Sla nieuwe persoon op met de huidige StamboomStorage-module.
        event.preventDefault(); // Geen herladen voordat de async opslag klaar is.
        if (!canEdit || !addingToId) return; // Weiger ongeldige of onbevoegde acties.
        const reference = allById.get(addingToId); // Zoek de werkelijk geselecteerde bestaande persoon.
        if (!reference) { setStatus('De geselecteerde persoon is niet meer beschikbaar.'); return; } // Bescherm tegen verouderde selectie.
        const first = safe($('fk-first').value); // Nieuwe roepnaam.
        const last = safe($('fk-last').value); // Nieuwe achternaam.
        const birth = safe($('fk-birth').value); // Alleen geboortedatum.
        const relation = $('fk-relation').value; // Expliciete relatiekeuze van gebruiker.
        if (!first || !last || !['kind','partner','vader','moeder'].includes(relation)) { setStatus('Vul de naam en relatie volledig in.'); return; } // Controleer minimale invoer.
        const treeId = window.StamboomStorage.getActiveTreeId(); // Verifieer rol opnieuw vlak vóór schrijven.
        if (treeId) { // Voor gedeelde/cloudstambomen nooit op verouderde rol vertrouwen.
            await determineRole(); // Vraag rol opnieuw op via bestaande Supabase-route.
            if (!canEdit) { setStatus('Je hebt geen bewerkrechten voor deze stamboom.'); dialog.close(); return; } // Weiger write bij onbekende rol.
        }
        const limit = await window.StamboomStorage.canAdd(); // Gebruik de bestaande limietcontrole.
        if (!limit.allowed) { setStatus('Persoonslimiet bereikt (' + limit.count + '/' + limit.max + ').'); return; } // Geen opslag bij limiet.
        const person = {}; // Bouw persoon op volgens het bestaande centrale schema.
        window.StamboomSchema.fields.forEach(field => { person[field] = ''; }); // Alle overige velden blijven leeg.
        person.Roepnaam = first; // Minimale naam voor View en Manager.
        person.Achternaam = last; // Minimale achternaam voor View en Manager.
        person.Geboortedatum = birth; // Geboortedatum alleen wanneer ingevuld.
        person.Geslacht = 'X'; // Geen geslacht afleiden uit relatie of naam.
        person.ID = window.genereerCode(person, allPeople); // Hergebruik de centrale unieke ID-generator.
        person.published = false; // Zelfde standaard als nieuwe personen via Manager.
        let parentUpdates = null; // Alleen waar nodig bestaande gerelateerde persoon bijwerken.
        if (relation === 'kind') { // Nieuw kind verwijst rechtstreeks naar de gekozen persoon.
            person[$('fk-parent-role').value === 'moeder' ? 'MoederID' : 'VaderID'] = addingToId; // Ouderschap expliciet toewijzen.
        } else if (relation === 'partner') { // Partnerrelatie blijft symmetrisch volgens de bestaande gegevensstructuur.
            person.PartnerID = addingToId; // Nieuwe persoon verwijst naar de bestaande partner.
            parentUpdates = { PartnerID: appendId(reference.PartnerID, person.ID) }; // Bestaande partner krijgt terugverwijzing.
        } else { // Nieuwe vader of moeder moet naar het geselecteerde kind wijzen.
            const key = relation === 'vader' ? 'VaderID' : 'MoederID'; // Bestaande veldnamen.
            parentUpdates = { [key]: appendId(reference[key], person.ID) }; // Wijzig uitsluitend het relevante ouderveld.
        }
        $('fk-save').disabled = true; // Voorkom dubbel klikken tijdens opslaan.
        try { // Bewaar nieuwe persoon en eventueel de wederzijdse relatie.
            const result = await window.StamboomStorage.add(person); // Centrale module controleert eveneens limieten.
            if (result !== true) { // Opslag is expliciet mislukt of geblokkeerd.
                setStatus(result && result.blocked ? 'Persoonslimiet bereikt.' : 'Persoon kon niet worden opgeslagen.'); // Geen succesmelding bij mislukking.
                return; // Er is niets aan bestaande relaties gewijzigd.
            }
            if (parentUpdates && !window.StamboomStorage.update(addingToId, parentUpdates)) { // Actualiseer bestaande persoon alleen na succesvolle toevoeging.
                const rollback = window.StamboomStorage.get().filter(item => safe(item.ID) !== person.ID); // Zet zo mogelijk de nieuwe persoon terug.
                window.StamboomStorage.set(rollback); // Vermijd een losse nieuwe partner of ouder.
                setStatus('Relatie opslaan mislukt; toevoeging is teruggedraaid.'); // Expliciete fout.
                return; // Stop zonder succesmelding.
            }
            dialog.close(); // Sluit het formulier na succesvolle opslag.
            reloadData(); // Herlaad alle personen, niet alleen de zichtbare subset.
            if (relation === 'vader' || relation === 'moeder') selectedId = person.ID; // Selecteer nieuwe ouder als startpersoon.
            if (role === 'editor' && person.published === false) { // Editors zien ongepubliceerde personen niet.
                setStatus('Persoon lokaal toegevoegd, maar ongepubliceerd. Alleen de Owner kan deze persoon publiceren.'); // Uitleg van de publicatieregel.
            } else { // Owners kunnen nieuwe verborgen records zelf zien.
                render(); // Teken de nieuwe persoon direct op de kaart.
                setStatus('Persoon lokaal opgeslagen. Vul overige gegevens aan in Manager en synchroniseer via Storage.'); // Leg vervolg uit.
            }
        } catch (error) { // Meld onvoorziene opslagfouten.
            console.error('[Familiekaart] Opslagfout:', error); // Technische diagnose.
            setStatus('Opslaan mislukt: ' + error.message); // Gebruik geen valse succesmelding.
        } finally { // Herstel de knop ook na een fout.
            $('fk-save').disabled = false; // Nieuwe poging toestaan.
        }
    }

    /* ======================= ZOEKEN, ZOOMEN EN INITIALISEREN ======================= */
    function bindSearch() { // Gebruik exact de bestaande popup-zoekmodule.
        search.addEventListener('input', () => { // Iedere zoekterm toont de standaard zoekresultaten.
            window.liveSearch({searchInput:search, dataset:visiblePeople, displayType:'popup', renderCallback: person => { // Geef zichtbare dataset door.
                selectedId = safe(person.ID); // Stel gekozen persoon in als generatie 1.
                collapsed.clear(); // Begin bij nieuwe selectie met alle takken open.
                render(); // Bouw vier generaties opnieuw.
            }});
        });
    }

    function setZoom(value) { // Pas zoom aan zonder verlies van gekozen startpersoon.
        zoom = Math.max(.5, Math.min(1.7, value)); // Grenzen van 50 tot 170 procent.
        diagram.style.zoom = String(zoom); // Zoom de hele boom inclusief connectoren.
        $('fk-zoom-label').textContent = Math.round(zoom * 100) + '%'; // Geef actuele schaal aan.
    }

    function bindPanning() { // Sta horizontaal en verticaal slepen van lege ruimte toe.
        let drag = null; // Bewaar beginpositie uitsluitend tijdens slepen.
        viewport.addEventListener('pointerdown', event => { // Reageer alleen op een primaire muisklik.
            if (event.button !== 0 || event.target.closest('button,a,input,.fk-card')) return; // Bediening en kaarten blijven klikbaar.
            drag = {x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop}; // Startpositie opslaan.
        });
        viewport.addEventListener('pointermove', event => { // Verplaats inhoud wanneer slepen actief is.
            if (!drag) return; // Geen actie zonder muisknop.
            viewport.scrollLeft = drag.left - (event.clientX - drag.x); // Horizontaal verschuiven.
            viewport.scrollTop = drag.top - (event.clientY - drag.y); // Verticaal verschuiven.
        });
        ['pointerup','pointercancel','pointerleave'].forEach(name => viewport.addEventListener(name, () => { drag = null; })); // Stop slepen.
    }

    async function initialize() { // Start alle functies na het laden van de scripts.
        if (!window.StamboomStorage || !window.StamboomSchema || !window.genereerCode || !window.liveSearch) { // Controleer afhankelijkheden.
            setStatus('Familiekaart kan niet starten: een bestaande module ontbreekt.'); // Laat fout zichtbaar voor gebruiker.
            return; // Voorkom gedeeltelijke initialisatie.
        }
        await determineRole(); // Verifieer de toegangsrechten van deze stamboom.
        reloadData(); // Laad personen volgens de vastgestelde visuele publicatiefilter.
        buildLegend(); // Toon de zeven symbolen met hun betekenis boven de Familiekaart.
        $('fk-parent-up').addEventListener('click', selectParent); // Stijg één generatie via vader, anders moeder.
        bindSearch(); // Gebruik de bestaande zoekfunctie voor de startpersoon.
        bindPanning(); // Activeer scrollen en slepen.
        $('fk-relation').addEventListener('change', refreshParentRole); // Pas ouderkeuze aan op relatie.
        $('fk-cancel').addEventListener('click', () => dialog.close()); // Annuleren zonder gegevenswijziging.
        $('fk-form').addEventListener('submit', savePerson); // Opslaan via de centrale opslagmodule.
        $('fk-zoom-in').addEventListener('click', () => setZoom(zoom + .1)); // Stapje inzoomen.
        $('fk-zoom-out').addEventListener('click', () => setZoom(zoom - .1)); // Stapje uitzoomen.
        $('fk-reset').addEventListener('click', () => { collapsed.clear(); setZoom(1); reloadData(); render(); }); // Terug naar 100% en alle takken open.
        setZoom(1); // Start met volledige grootte.
        render(); // Toon de instructie om de eerste persoon te zoeken.
    }

    initialize().catch(error => { console.error('[Familiekaart] Startfout:', error); setStatus('Familiekaart kon niet worden gestart.'); }); // Toon init-fouten expliciet.
})(); // Sluit de module zonder globale vervuiling.
