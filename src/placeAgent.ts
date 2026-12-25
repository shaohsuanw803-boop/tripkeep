import { english, tr } from './language.ts'
import { storeFinder } from './operatorLookup.ts'
import type { Guide } from './placeGuides.ts'
import { guideFor } from './guideLookup.ts'
import {
  attraction,
  dining,
  cuisineList,
  hoursList,
  hasStreet,
  listingSearch,
  osmLink,
  webSearch,
  website,
  wikiLink,
  listedPhone,
  type PublicVenue,
  type VenueDetails,
} from './venueFacts.ts'

export type Topic =
  | 'food'
  | 'prices'
  | 'sun'
  | 'weather'
  | 'tickets'
  | 'booking'
  | 'hours'
  | 'phone'
  | 'access'
  | 'visit'
  | 'reviews'
  | 'location'
  | 'diet'
  | 'future'
  | 'help'
const isShop = ({ kind }: PublicVenue) =>
  [
    'supermarket',
    'convenience',
    'department',
    'mall',
    'grocery',
    'shop',
    'books',
    'bottle',
    'fashion',
    'pharmacy',
    'electronics',
    'bike',
    'fuel',
  ].includes(kind)
export function placeTopic(input: string, place: PublicVenue): Topic {
  const q = input.normalize('NFKC').trim().toLowerCase().replace(/[’']/g, '')
  // Limit this assistant to the current, explicitly chosen public venue. No
  // words from a passenger are ever passed through to a website or weather API.
  if (!q || q.length > 220) return 'help'
  if (
    dining(place.kind) &&
    (/\b(?:no|avoid|exclude|without|allergic to|sensitive to|not eat(?:ing)?|cant eat|dont eat|free of)\s+\S+|\b(?:nut|dairy|gluten|wheat|meat|egg|shellfish|lactose)[ -]?free\b|\b(?:dietary|ingredients?|intoleran\w*|restrictions?|shellfish|sesame|lactose|pescatarian|pregnan\w*)\b/u.test(
      q,
    ) ||
      /不[想能可]?吃|忌口|不含|不要放|去掉|不加|不能碰|无奶|无乳|贝类|海鲜过敏|乳糖|配料|纯素|孕妇/u.test(
        q,
      ))
  )
    return 'diet'
  if (
    /\b(allerg\w*|celiac|coeliac|gluten|vegan|vegetarian|kosher|halal|nuts?|peanut\w*|dairy)\b|素食|吃素|麸质|过敏|花生|清真/u.test(
      q,
    )
  )
    return 'diet'
  if (/\b(sunrise|sunset|dawn|dusk|sun (?:sets?|rises?))\b|日落|日出|夕阳/u.test(q))
    return /\b(tomorrow|next|yesterday|weekend|\w+day)\b|明天|明日|下周|周末|后天|周[一二三四五六日天]/u.test(
      q.replace(/\btoday\b/g, ''),
    )
      ? 'future'
      : 'sun'
  if (
    /\b(weather|wind|winds|windy|wind speed|windier|forecast|warm|cold|hot outside|temp(?:erature)?|rain\w*|umbrella|sunny|cloud\w*|raining|rains)\b|天气|风大|温度|气温|下雨|带伞|晴天|多云|冷吗|热吗/u.test(
      q,
    )
  )
    return /\b(tomorrow|tonight|next|later|weekend|yesterday|(?:mon|tue|wednes|thu|fri|satur|sun)day|tuesday|thursday|morning|evening|afternoon|midnight|noon|in \d+ hours?|at \d{1,2})\b|\b\d{1,2}(?::\d\d)?\s*(?:[ap]\.?m\.?)\b|\b\d\d?:\d\d\b|明天|明日|[下上这]周|礼拜|星期|周[一二三四五六日天末]|后天|今晚|[上中下]午|早上|晚上|[零一二三四五六七八九十\d]+点/u.test(
      q,
    )
      ? 'future'
      : 'weather'
  if (/\b(wheelchair|accessib\w*|step free|step-free)\b|无障碍|轮椅/u.test(q)) return 'access'
  if (
    /\b(tickets?|admission|entry|fee|how much|prices?|costs?|free|passes)\b|票|门价|价格|多少钱|免费|收费/u.test(
      q,
    )
  )
    return dining(place.kind) || isShop(place) ? 'prices' : 'tickets'
  if (isShop(place) && /\b(level|floor|entrance|store directions)\b|楼层|几楼|哪层|入口/u.test(q))
    return 'visit'
  if (/\b(reserv\w*|book(?:ing)?s?|tables?)\b|订座|订位|预约|预订/u.test(q))
    return dining(place.kind) ? 'booking' : 'tickets'
  if (/\b(open\w*|clos\w*|hours?|when)\b|营业|开门|关门|开放时间|几点开|几点关/u.test(q)) return 'hours'
  if (/\b(telephone|call|contact|phone|number|ring)\b|联系|打给|电话/u.test(q)) return 'phone'
  if (/\b(ratings?|reviews?|stars?|photos?|pictures?)\b|评价|评论|照片|图片|评分/u.test(q))
    return 'reviews'
  if (
    /\b(address|location|where is|directions?|how (?:do i |can i |to )?get (?:there|here|to))\b|地址|在哪|怎么去|如何到达/u.test(
      q,
    )
  )
    return 'location'
  if (
    /\b(food|what (?:should|can|could) (?:we|i) get|eat\w*|dishes|dish|try|drink\w*|order|menu|lunch|breakfast|dinner|specialt\w*|speciali\w*|cuisine)\b|吃|点什么|菜|美食|喝什么/u.test(
      q,
    )
  )
    return 'food'
  if (
    /\b(see|visit|views?|look|explore|highlights?|experience|sights?|what to do|about|tell me|activities|attractions?|worth|recommend\w*|suggest\w*|things to do|best|tip\w*)\b|介绍|推荐|好玩|风景|景点|看什么|特色|怎么玩|值得/u.test(
      q,
    )
  )
    return dining(place.kind) ? 'food' : 'visit'
  return 'help'
}

export function ticketLabel(guide?: Guide) {
  if (guide?.name === 'St Kilda Beach') return tr('Penguin viewing', '企鹅观赏预约')
  if (guide?.name === 'Melbourne Cricket Ground') return tr('Tour tickets', '参观门票')
  if (guide?.name === 'National Gallery of Victoria') return tr('Exhibition tickets', '展览门票')
  return tr('Tickets', '门票')
}
// Cuisine tags describe a style of cooking, not an inventory. These ideas are
// deliberately distinct from the individual entries checked on operator menus.
const ideas: Record<string, [string, string]> = {
  italian: ['wood-fired pizza or handmade pasta', '柴烤披萨或手工意面'],
  japanese: ['gyoza or a rice bowl', '日式煎饺或盖饭'],
  chinese: ['dumplings or stir-fried noodles', '饺子或炒面'],
  thai: ['pad see ew or green curry', '泰式炒河粉或绿咖喱'],
  vietnamese: ['phở or a bánh mì', '越南河粉或越式法棍'],
  korean: ['bibimbap or a savoury pancake', '拌饭或韩式煎饼'],
  indian: ['dal or biryani', '扁豆咖喱或香料焖饭'],
  malaysian: ['laksa or nasi lemak', '叻沙或椰浆饭'],
  mexican: ['tacos or a quesadilla', '墨西哥玉米饼或芝士烤饼'],
  greek: ['souvlaki or spanakopita', '希腊烤肉串或菠菜派'],
  turkish: ['pide or gözleme', '土耳其船形披萨或薄饼'],
  pizza: ['a margherita or mushroom pizza', '玛格丽特或蘑菇披萨'],
  pasta: ['a slow-cooked ragù or fresh ravioli', '炖肉酱意面或意式饺子'],
  burger: ['a classic cheeseburger', '经典芝士汉堡'],
  sushi: ['nigiri or a hand roll', '握寿司或手卷'],
  coffee_shop: ['a flat white or a batch brew', '澳白或滴滤咖啡'],
  breakfast: ['poached eggs on toast', '水波蛋配烤面包'],
  brunch: ['smashed avocado on toast', '牛油果吐司'],
  chicken: ['a roast chicken roll', '烤鸡卷'],
  fish_and_chips: ['grilled fish or potato cakes', '烤鱼或薯饼'],
  sandwich: ['a toasted sandwich', '烤三明治'],
  noodle: ['a bowl of soup noodles', '一碗汤面'],
  kebab: ['a mixed kebab wrap', '混合烤肉卷'],
  bubble_tea: ['oolong milk tea', '乌龙奶茶'],
  ice_cream: ['a scoop of seasonal sorbet', '时令果味冰沙'],
  french: ['onion soup or a tarte Tatin', '洋葱汤或翻转苹果塔'],
}
export function placeProfile(place: PublicVenue, data?: VenueDetails) {
  const g = guideFor(place)
  const food = dining(place.kind)
  const menu = website(g?.menu) ?? website(data?.menu)
  const site = website(g?.website) ?? website(data?.website)
  const finder = site ? undefined : storeFinder(place, data)
  const tickets = website(g?.tickets)
  const booking = website(g?.booking) ?? website(data?.booking)
  const phone = listedPhone(g?.store?.phone ?? data?.phone)
  // These are published weekly hours, never a real-time open/closed claim.
  const hours = hoursList(data?.hours, english)
  const address = g?.store?.address ?? [place.point.detail, data?.postcode].filter(Boolean).join(' ')
  const pin = [place.point.lat.toFixed(5), place.point.lon.toFixed(5)].join(', ')
  const street = !!g?.store || hasStreet(place.point)
  const location = street ? address : [address, pin].filter(Boolean).join(' ')
  const cuisine = cuisineList(data)
  const wiki = wikiLink(data)
  const onMap = listingSearch(
    g?.store
      ? { ...place, point: { ...place.point, detail: address.replace(/ VIC \d{4}$/, '') } }
      : place,
  )
  const source = osmLink(data)
  const out = attraction(place.kind) || (!!g && !food && !g.store)
  const idea = data?.cuisine
    ?.split(';')
    .map((k) => (Object.hasOwn(ideas, k) ? ideas[k] : undefined))
    .find(Boolean)
  const check = site ?? finder ?? webSearch(place)
  return {
    place,
    data,
    g,
    food,
    out,
    menu,
    site,
    finder,
    booking,
    tickets,
    phone,
    hours,
    address,
    street,
    pin,
    location,
    cuisine,
    wiki,
    onMap,
    source,
    check,
    idea,
  }
}

export type Profile = ReturnType<typeof placeProfile>
type Reply = {
  note: string
  url?: string
  label?: string
  examples?: [string, string][]
  citation?: string
}
export function placeReply(topic: Topic, p: Profile): Reply {
  const { place, g, food, site, check, menu, idea, onMap, booking, tickets, phone, data, wiki, hours } =
    p
  const label = site
    ? tr('Website', '网站')
    : p.finder
      ? tr('Store finder', '门店查询')
      : tr('Search the web', '网页搜索')
  const menuLink = menu ?? webSearch(place, 'menu')
  const menuLabel = menu ? tr('See menu', '看菜单') : tr('Search for menu', '搜索菜单')
  switch (topic) {
    case 'prices':
      if (!food)
        return {
          note: tr(
            'Check the retailer for current prices and stock at this store.',
            '请向店家查询该分店的现价和库存。',
          ),
          url: check,
          label,
        }
      return {
        note: menu
          ? tr('Check the current menu for prices and set menus.', '请查看当前菜单的单点或套餐价格。')
          : tr('Check this branch’s current menu for prices.', '请查看这家分店的最新菜单价格。'),
        url: menuLink,
        label: menuLabel,
      }
    case 'food': {
      if (!food)
        return {
          note: tr(
            'No restaurant menu is listed for this place. Check the venue for dining options.',
            '这里没有餐厅菜单，餐饮信息请查看场地方说明。',
          ),
          url: check,
          label,
        }
      if (g?.dishes?.length && menu)
        return {
          note: tr(...g.info),
          examples: g.dishes,
          url: menu,
          label: menuLabel,
          citation: g.checked,
        }
      if (idea)
        return {
          note: tr(
            'Look for ' + idea[0] + '. This is a cuisine suggestion. Check the menu for today’s dishes.',
            '按菜系可以找找' + idea[1] + '，当天供应以菜单为准。',
          ),
          url: menuLink,
          label: menuLabel,
        }
      return {
        note: tr(
          'I don’t have a verified dish list for this branch. Check its menu for today’s options.',
          '还没有这家店核实过的菜品，可查看当天菜单。',
        ),
        url: menuLink,
        label: menuLabel,
      }
    }
    case 'diet':
      return {
        note: tr(
          'Please confirm ingredients and preparation with the staff before ordering.',
          '点餐前请向店员确认食材和制作方式。',
        ),
        url: menu ?? check,
        label: menu ? menuLabel : label,
      }
    case 'tickets':
      return tickets
        ? {
            note:
              g?.name === 'St Kilda Beach'
                ? tr(
                    'This booking is for penguin viewing at the pier.',
                    '这里预约的是码头的企鹅观赏活动。',
                  )
                : g?.name === 'Melbourne Cricket Ground'
                  ? tr(
                      'Check stadium tour times and admission with the operator.',
                      '查看场馆参观时间和票务。',
                    )
                  : tr(
                      'Pick your date on the official page for current prices and availability.',
                      '选择参观日期，查看官方票价和剩余场次。',
                    ),
            url: tickets,
            label: ticketLabel(g),
          }
        : {
            note: tr(
              'I don’t have a verified ticket page for this place. Check with the venue before travelling.',
              '未找到核实过的购票链接，请出发前向场地方确认。',
            ),
            url: check,
            label,
          }
    case 'booking':
      return {
        note: booking
          ? tr('Choose a day and party size with the restaurant.', '请在餐厅页面选择日期与人数。')
          : tr('Check directly with this branch for a table.', '请直接向这家分店确认座位。'),
        url: booking ?? check,
        label: booking ? tr('Reserve a table', '订座') : label,
      }
    case 'hours':
      return {
        note: hours.length
          ? tr('Listed weekly hours · ', '地图常规时间 · ') +
            hours.join(' · ') +
            tr('. Holiday hours can change.', '，节假日可能调整。')
          : tr(
              'Check today’s hours with the venue, especially on public holidays.',
              '当天营业时间请向店家核对，特别是节假日。',
            ),
        url: site ?? p.finder ?? onMap,
        label: site || p.finder ? label : tr('Find on Google Maps', '在 Google 地图查找'),
      }
    case 'access':
      return {
        note:
          data?.wheelchair === 'yes'
            ? tr(
                'The map lists wheelchair access. Confirm the entrance with the venue.',
                '地图标有轮椅通道，请向场地方确认入口。',
              )
            : data?.wheelchair === 'limited'
              ? tr(
                  'The map lists limited wheelchair access. Contact the venue about the entrance.',
                  '轮椅通行受限，请向场地方确认入口。',
                )
              : data?.wheelchair === 'no'
                ? tr(
                    'The listing marks this place as inaccessible by wheelchair. Please confirm directly.',
                    '地图标为轮椅无法通行，出发前请再次核对。',
                  )
                : tr(
                    'I couldn’t verify a wheelchair-accessible entrance. Please check with the venue.',
                    '没有核实到无障碍入口，请向场地方确认。',
                  ),
        url: check,
        label,
      }
    case 'phone':
      return {
        note: phone?.text ?? tr('No verified phone number is listed here.', '暂无可用的联系电话。'),
        url: check,
        label,
      }
    case 'reviews':
      return {
        note: tr(
          'Look up this branch on Google Maps for public reviews and photos.',
          '可在 Google 地图搜索这家分店，查看公开评价和照片。',
        ),
        url: onMap,
        label: tr('Find on Google Maps', '在 Google 地图查找'),
      }
    case 'visit':
      return g
        ? {
            note: tr(...g.info),
            url: g.source,
            label: g.store ? tr('Store details', '门店信息') : tr('Read the guide', '查看来源'),
            citation: g.checked,
          }
        : {
            note: [place.point.name, p.location].join(' · '),
            url: wiki ?? check,
            label: wiki ? 'Wikipedia' : label,
          }
    case 'location':
      return {
        note: place.point.name + ' · ' + p.location,
        url: onMap,
        label: tr('Find on Google Maps', '在 Google 地图查找'),
      }
    case 'future':
      return {
        note: tr(
          'I can check current weather here. Choose a date on the forecast site for later conditions.',
          '我可以查询这里的当前天气。其他日期请查看天气预报。',
        ),
        url: 'https://www.bom.gov.au/vic/forecasts/melbourne.shtml',
        label: tr('Melbourne forecast', '墨尔本预报'),
      }
    default:
      if (isShop(place))
        return {
          note: tr(
            'Ask about the address, opening hours or how to contact this store.',
            '可以问门店地址、营业时间或联系方式。',
          ),
        }
      return {
        note: food
          ? tr(
              'Ask about dishes, opening hours, bookings or the weather.',
              '可以问推荐菜、营业时间、订座或天气。',
            )
          : tr(
              'Ask about visiting, tickets, opening hours or the weather.',
              '可以问看点、门票、开放时间或天气。',
            ),
      }
  }
}
