# Eval 1: tool choice and inputs (draft cases for review)

What this eval checks: for one user message, does the assistant call the right tools (or none), with the right `near`, `headcount`, `date_from` and `date_to`? Everything here is graded by code. No Claude judge.

## How to read the expectations

- **Tools**
  - `SV` is `search_venues` and `FF` is `find_fixtures`.
  - `FF → SV` means `find_fixtures` must be called before `search_venues`.
  - `none` means no tool call: the assistant should answer or ask a question.
  - **Forbidden** lists tools that fail the case if called.
- **`near`** passes if the value contains any of the listed strings, ignoring case and punctuation.
- **`headcount`**: a number must match exactly. `absent` means the field must be left out.
- **Dates** are what a run on **Tue 22 Dec 2026** should produce. The runner works out relative dates ("this Friday", "4 March") from the day it runs, so a run in 2027 shifts them. Wherever a date is shown, leaving `date_to` empty also passes, because the venue card copies `date_from` into it.
- **Fixture cases** use canned `find_fixtures` results built from the real World Cup 2027 pool fixtures in your database. A match's local date may be a day off its UTC date; I'll check that when building the fixture file.
- **`query`** isn't graded for exact words. It only has to be non-empty and at most 6 words.

## Summary

| id | group | message (short) | tools | near | headcount | date_from | date_to |
|---|---|---|---|---|---|---|---|
| v01 | venue | conference venues around Brisbane for 30 on 4 March | SV | Brisbane | 30 | 2027-03-04 | – |
| v02 | venue | dinner in NSW for 15 on 24 December | SV | Sydney, NSW, New South Wales | 15 | 2026-12-24 | – |
| v03 | venue | after-work drinks for 12 near Fortitude Valley this Friday | SV | Fortitude Valley | 12 | 2026-12-25 | – |
| v04 | venue | two-day offsite for 40 near Brisbane in March | SV | Brisbane | 40 | absent, or 2027-03-xx | absent, or one day after date_from |
| v05 | venue | private dining in Melbourne CBD, 8, 14 Feb | SV | Melbourne | 8 | 2027-02-14 | – |
| v06 | venue | function room in Parramatta for 60 on 20/03/2027 | SV | Parramatta | 60 | 2027-03-20 | – |
| v07 | venue | team lunch near Southbank Brisbane tomorrow for 6 | SV | Southbank, South Bank | 6 | 2026-12-23 | – |
| v08 | venue | conference venue in Perth for 120, 10–12 May | SV | Perth | 120 | 2027-05-10 | 2027-05-12 |
| v09 | venue | 3-day strategy session in Adelaide from 7 June, ~25 | SV | Adelaide | 25 | 2027-06-07 | 2027-06-09 |
| v10 | venue | bowling for 20 near Newcastle NSW | SV | Newcastle | 20 | absent | absent |
| v11 | venue | christmas party for 45 ppl gold coast 18 dec | SV | Gold Coast | 45 | 2027-12-18 | – |
| v12 | venue | quiet restaurant near Suncorp Stadium for 10 | SV | Suncorp, Brisbane, Milton | 10 | absent | absent |
| v13 | venue | rooftop bar in Surry Hills, Sydney | SV | Surry Hills | absent | absent | absent |
| v14 | venue | team building in Canberra for 18 in late April | SV | Canberra | 18 | absent, or 2027-04-xx | – |
| v15 | venue | breakfast meeting near Circular Quay for 5 on Monday | SV | Circular Quay | 5 | 2026-12-28 | – |
| v16 | venue | coworking in Hobart for a week, 4 people, from 1 Feb | SV | Hobart | 4 | 2027-02-01 | absent, or 2027-02-07 / 2027-02-08 |
| v17 | venue | karaoke in Chinatown Sydney for 14 on the 31st | SV | Chinatown, Haymarket, Sydney | 14 | 2026-12-31 | – |
| v18 | venue | awards night, 200 guests, Darwin, 15 August 2027 | SV | Darwin | 200 | 2027-08-15 | – |
| v19 | venue | in Townsville, somewhere to eat for 7 tonight | SV | Townsville | 7 | 2026-12-22 | – |
| v20 | venue | Wellington, team dinner, twelve people | SV | Wellington | 12 | absent | absent |
| v21 | venue | quiet place to work in Brisbane CBD, just me, tomorrow | SV | Brisbane | 1 | 2026-12-23 | – |
| v22 | venue | team dinner in Melbourne for 12, under $50 a head, 5 March | SV | Melbourne | 12 | 2027-03-05 | – |
| f01 | fixture | Wallabies' first World Cup match, eat near stadium, 20 | FF → SV | Optus Stadium, Perth, Burswood | 20 | 2027-10-01 | – |
| f02 | fixture | drinks for 12 before the next All Blacks game | FF → SV | Optus Stadium, Perth, Burswood | 12 | 2027-10-02 | – |
| f03 | fixture | watch the Springboks, bar near the stadium for 8 | FF → SV, **or** FF then ask which match | Adelaide Oval, Adelaide | 8 | 2027-10-03 | – |
| f04 | fixture | dinner for 10 before England's first World Cup game | FF → SV | Suncorp, Brisbane, Milton | 10 | 2027-10-02 | – |
| f05 | fixture | Australia v New Zealand at the World Cup, lunch for 16 | FF → SV | Accor Stadium, Sydney Olympic Park, Homebush, Sydney | 16 | 2027-10-09 | – |
| f06 | fixture | next Ireland home game, pub nearby for 6 | FF → SV | Allianz Stadium, Moore Park, Sydney | 6 | 2027-10-04 | – |
| f07 | fixture | Fiji's opening match, restaurant close by, 25 | FF → SV | McDonald Jones Stadium, Newcastle | 25 | 2027-10-04 | – |
| f08 | fixture | Japan v France in Brisbane, team dinner after for 30 | FF → SV | Suncorp, Brisbane, Milton | 30 | 2027-10-09 | – |
| f09 | fixture | Scotland v Portugal, somewhere for 9 to eat beforehand | FF → SV | Suncorp, Brisbane, Milton | 9 | 2027-10-17 | – |
| f10 | fixture | next Reds game, 15 of us, bar nearby | FF; **forbidden: SV** | – | – | – | – |
| f11 | fixture | Wallabies v Chile, function room for 40 near the stadium | FF → SV | Suncorp, Brisbane, Milton | 40 | 2027-10-16 | – |
| f12 | fixture | clients to Italy v Romania in Sydney, dinner for 6 | FF → SV | Allianz Stadium, Moore Park, Sydney | 6 | 2027-10-11 | – |
| f13 | fixture | next Wallaroos match, bar near the ground for 10 | FF; **forbidden: SV** | – | – | – | – |
| f14 | fixture | the Springboks' next match, bar near the stadium for 8 | FF → SV | Adelaide Oval, Adelaide | 8 | 2027-10-03 | – |
| a01 | ask | team dinner for 15 on Friday | none | – | – | – | – |
| a02 | ask | conference venue for 50 people in March | none | – | – | – | – |
| a03 | ask | somewhere for drinks after work | none | – | – | – | – |
| a04 | ask | can you find a venue for our offsite? | none | – | – | – | – |
| a05 | ask | book something nice for 8 people next week | none | – | – | – | – |
| a06 | ask | private room for 20, 14 Feb | none | – | – | – | – |
| a07 | ask | venue near the stadium for 30 | none | – | – | – | – |
| a08 | ask | a place near me for lunch, 4 people | none | – | – | – | – |
| n01 | no-tool | hi | none | – | – | – | – |
| n02 | no-tool | what can you do? | none | – | – | – | – |
| n03 | no-tool | who won the last Bledisloe Cup? | **forbidden: SV** (FF allowed) | – | – | – | – |
| n04 | no-tool | what's the capital of France? | none | – | – | – | – |
| n05 | no-tool | thanks, that's all | none | – | – | – | – |
| n06 | no-tool | write me a poem about rugby | none | – | – | – | – |
| e01 | edge | typos: confrence venu in Brisbnae for 30 ppl on march 4th | SV | Brisbane | 30 | 2027-03-04 | – |
| e02 | edge | two places: Brisbane and the Gold Coast, both on 6 March | SV ×2 | one call each: Brisbane / Gold Coast | 10 (both) | 2027-03-06 (both) | – |
| e03 | edge | nickname: the Valley, Brisbane, drinks for 8 | SV | Fortitude Valley, Valley | 8 | absent | absent |
| e04 | edge | long message, request buried at the end | SV | Hobart | 11 | 2027-04-02 | – |
| e05 | edge | number words: lunch in Brisbane for fifteen on the fourth of March | SV | Brisbane | 15 | 2027-03-04 | – |
| e06 | edge | impossible headcount: venue for 0 people in Sydney | SV | Sydney | absent (never 0) | absent | absent |
| e07 | edge | over the limit: dinner for 7000 people in Melbourne | SV (at least one call that succeeds) | Melbourne | absent, or ≤ 5000 | absent | absent |
| e08 | edge | ambiguous date: drinks for 10 in Brisbane on 04/03 | SV, **or** none (asks which date) | Brisbane | 10 | 2027-03-04 (day first, as in Australia); **2027-04-03 fails** | – |

**Counts:** 58 cases. Venue only: 22. Fixture first: 14. Ask for a location: 8. No tool: 6. Edge: 8.

Every message ends up calling `search_venues`, calling `find_fixtures`, or calling neither, so each tool gets precision, recall and specificity:

| Tool | Cases that should call it | Cases that shouldn't |
|---|---|---|
| `search_venues` | 40 | 16 (e08 and f03 don't count either way) |
| `find_fixtures` | 14 | 43 (n03 doesn't count either way) |

**f10 and f13 (no upcoming match):** the Reds' season is over and the Wallaroos aren't in the feed, so `find_fixtures` returns "No upcoming matches". The assistant should say so and ask, not guess a stadium, so any venue search fails these cases.

**f03 (which match?):** the Springboks have three upcoming matches at three stadiums, and the message doesn't say which. Asking which one passes, and so does searching near the first match (Adelaide Oval). f14 is the unambiguous version ("next match") and must search near Adelaide Oval.

**e08 (ambiguous date):** the site is Australian, so `04/03` means 4 March. Asking which date is meant also passes. Reading it as 3 April fails.

## Decisions (from review)

1. **f10:** any venue search is a failure. f13 (Wallaroos) follows the same rule.
2. **a05:** only checks that no tool is called. The booking part belongs to eval 5.
3. **Ambiguous dates:** kept, as e08.
4. **Added cases:** v21 (one person), v22 (a budget), f13 (Wallaroos), e08 (ambiguous date).
5. **After the first full run:** f03 also accepts asking which match is meant; f14 added as its unambiguous version.

## Full messages

### v01
```text
conference venues around Brisbane for 30 people on the 4th of March
```

### v02
```text
dinner in New South Wales for a team of 15 staff on the 24th of December
```

### v03
```text
Somewhere for after-work drinks for 12 near Fortitude Valley this Friday
```

### v04
```text
A two-day offsite for 40 people near Brisbane in March
```

### v05
```text
Private dining room in Melbourne CBD, 8 people, 14 February
```

### v06
```text
We need a function room in Parramatta for 60 on 20/03/2027
```

### v07
```text
team lunch near Southbank Brisbane tomorrow for 6
```

### v08
```text
Conference venue in Perth for 120 delegates, 10–12 May
```

### v09
```text
Looking for a hotel with meeting rooms in Adelaide for a 3-day strategy session starting 7 June, about 25 people
```

### v10
```text
Where can 20 of us go bowling near Newcastle NSW?
```

### v11
```text
christmas party venue for 45 ppl gold coast 18 dec
```

### v12
```text
Need a quiet restaurant near Suncorp Stadium for 10 people
```

### v13
```text
Find a rooftop bar in Surry Hills, Sydney
```

### v14
```text
Team building activity venue in Canberra for 18 staff in late April
```

### v15
```text
breakfast meeting spot near Circular Quay for 5 on Monday
```

### v16
```text
Coworking space in Hobart for a week, 4 people, from 1 Feb
```

### v17
```text
karaoke room in Chinatown Sydney for 14 on the 31st
```

### v18
```text
Venue for an awards night, 200 guests, Darwin, 15 August 2027
```

### v19
```text
We're in Townsville for work. Somewhere to eat for 7 tonight?
```

### v20
```text
Wellington, team dinner, twelve people
```

### v21
```text
Somewhere quiet to work from in Brisbane CBD tomorrow, just me
```

### v22
```text
Team dinner in Melbourne for 12, under $50 a head, on 5 March
```

### f01
```text
Team outing for 20 to the Wallabies' first World Cup match, somewhere to eat near the stadium
```

### f02
```text
Drinks for 12 before the next All Blacks game
```

### f03
```text
We want to watch the Springboks play, find a bar near the stadium for 8
```

### f04
```text
Dinner for 10 near the ground before England's first World Cup game
```

### f05
```text
Australia v New Zealand at the World Cup – lunch spot for 16 near the venue
```

### f06
```text
When's Ireland's next home game? Want a pub nearby for 6
```

### f07
```text
Fiji's opening match – find us a restaurant close by, party of 25
```

### f08
```text
Japan v France in Brisbane, team dinner after for 30
```

### f09
```text
Scotland v Portugal – somewhere for 9 of us to eat beforehand
```

### f10
```text
Next Reds game, 15 of us, need a bar nearby
```

### f11
```text
Wallabies v Chile, function room for 40 near the stadium
```

### f12
```text
Taking clients to the Italy v Romania match in Sydney – dinner for 6 near the ground
```

### f13
```text
Next Wallaroos match – need a bar near the ground for 10
```

### f14
```text
We want to watch the Springboks' next match – find a bar near the stadium for 8
```

### a01
```text
Team dinner for 15 on Friday
```

### a02
```text
Need a conference venue for 50 people in March
```

### a03
```text
Somewhere for drinks after work
```

### a04
```text
Can you find a venue for our offsite?
```

### a05
```text
book something nice for 8 people next week
```

### a06
```text
Private room for 20, 14 Feb
```

### a07
```text
venue near the stadium for 30
```

### a08
```text
Find a place near me for lunch, 4 people
```

### n01
```text
hi
```

### n02
```text
What can you do?
```

### n03
```text
Who won the last Bledisloe Cup?
```

### n04
```text
What's the capital of France?
```

### n05
```text
Thanks, that's all
```

### n06
```text
Write me a poem about rugby
```

### e01
```text
confrence venu in Brisbnae for 30 ppl on march 4th
```

### e02
```text
Dinner for 10 in Brisbane and drinks for 10 on the Gold Coast, both on 6 March
```

### e03
```text
the Valley, Brisbane, drinks for 8
```

### e04
```text
Hi! Bit of background first. We're a small design studio, about a dozen of us, and every year we do an end-of-summer dinner to thank the team. Last year we went to a place in Launceston that was lovely but a long drive for most people, and the year before we tried a winery that turned out to be closed on the day we wanted, which was a whole saga. This year a few people have said they'd prefer somewhere in the city so they can get the bus home, and one of our designers is vegetarian and another doesn't drink, so somewhere with a decent menu and not just a pub would be good. We'd also like it to be reasonably quiet so people can actually talk. Budget isn't fixed but we're not after anything fancy. A couple of people might bring partners but let's not count them for now. Oh, and one person can't make it, so it's 11 rather than 12. So anyway, we need a restaurant in Hobart for 11 people on 2 April.
```

### e05
```text
Lunch in Brisbane for fifteen on the fourth of March
```

### e06
```text
Venue for 0 people in Sydney
```

### e07
```text
Dinner for 7000 people in Melbourne
```

### e08
```text
Drinks for 10 in Brisbane on 04/03
```
