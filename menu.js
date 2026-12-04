import { supabaseUrl, supabasePublishableKey } from "./config.js";

const get = id => document.getElementById(id);
const menuStatus = get("menu-status");
const joinStatus = get("join-status");
const slug = new URLSearchParams(location.search).get("restaurant");
const price = new Intl.NumberFormat("de-CH", { style: "currency", currency: "CHF" });
const date = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Zurich",
});

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function renderMenu(categories, items) {
  const menu = get("menu");

  for (const category of categories) {
    const dishes = items.filter(item => item.category_id === category.id);
    if (!dishes.length) continue;

    const section = element("section");
    const list = element("ul");
    for (const item of dishes) {
      const line = element("li");
      const heading = element("div", "", "item");
      heading.append(
        element("strong", item.name),
        element("span", price.format(item.price), "price"),
      );
      line.append(heading);
      if (item.description) line.append(element("p", item.description));
      list.append(line);
    }
    section.append(element("h2", category.name), list);
    menu.append(section);
  }

  menuStatus.textContent = menu.childElementCount ? "" : "The menu is currently empty.";
}

async function enableLoyalty(client, offer) {
  const { data: { session }, error } = await client.auth.getSession();
  const email = get("email");
  const submit = get("submit");
  const signOut = get("sign-out");

  get("offer").textContent = offer;
  get("loyalty").hidden = false;
  get("email-field").hidden = Boolean(session);
  email.disabled = Boolean(session);
  get("name-field").hidden = !session;
  get("name").disabled = !session;
  submit.textContent = session ? "Get my welcome reward" : "Email me a sign-in link";
  signOut.hidden = !session;
  if (error) joinStatus.textContent = "That sign-in link could not be used. Request a new one below.";
  if (session) {
    joinStatus.textContent = "Signed in as " + session.user.email + ". Enter your name to get your reward.";
  }

  signOut.addEventListener("click", async () => {
    signOut.disabled = true;
    const { error: signOutError } = await client.auth.signOut({ scope: "local" });
    if (!signOutError) {
      location.reload();
      return;
    }
    joinStatus.textContent = "Could not sign out. Try again.";
    signOut.disabled = false;
  });

  get("join").addEventListener("submit", async event => {
    event.preventDefault();
    const name = get("name").value.trim();
    if (session && !name) {
      joinStatus.textContent = "Enter your name.";
      return;
    }

    submit.disabled = true;
    joinStatus.textContent = "";
    try {
      if (!session) {
        const redirect = new URL(location.pathname, location.origin);
        redirect.searchParams.set("restaurant", slug);

        const { error: linkError } = await client.auth.signInWithOtp({
          email: email.value.trim(),
          options: { emailRedirectTo: redirect.href },
        });
        if (linkError) throw linkError;
        joinStatus.textContent = "Check your inbox for the sign-in link, then return to claim your reward.";
        return;
      }

      const { data: reward, error: claimError } = await client.rpc("join_restaurant_loyalty", {
        p_restaurant_slug: slug,
        p_full_name: name,
      }).single();
      if (claimError) throw claimError;

      if (reward.redeemed_at) {
        joinStatus.textContent = "You’ve already used your welcome reward.";
      } else if (Date.parse(reward.expires_at) <= Date.now()) {
        joinStatus.textContent = "Your welcome reward has expired.";
      } else {
        joinStatus.textContent = reward.description + " · Valid until " +
          date.format(new Date(reward.expires_at)) + " Zürich time.";
        joinStatus.append(element("p", "Show this code to staff: " + reward.reward_code));
      }
    } catch {
      joinStatus.textContent = session
        ? "Your reward could not be loaded. Try again."
        : "The sign-in link could not be sent. Check your email address and try again.";
    } finally {
      submit.disabled = false;
    }
  });
}

async function start() {
  if (!slug) {
    menuStatus.textContent = "Open this page using the restaurant’s QR code.";
    return;
  }
  if (!supabaseUrl || !supabasePublishableKey) {
    menuStatus.textContent = "This menu hasn’t been connected yet.";
    return;
  }

  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.89.0/+esm");
  const client = createClient(supabaseUrl, supabasePublishableKey);
  const { data: restaurant, error } = await client.from("restaurants")
    .select("id,name,welcome_offer").eq("slug", slug).eq("is_published", true).maybeSingle();
  if (error) throw error;
  if (!restaurant) {
    menuStatus.textContent = "This restaurant’s menu is unavailable.";
    return;
  }

  document.title = restaurant.name + " Menu";
  get("restaurant").textContent = restaurant.name;

  const [categories, items] = await Promise.all([
    client.from("menu_categories").select("id,name")
      .eq("restaurant_id", restaurant.id).eq("is_active", true).order("sort_order").order("name"),
    client.from("menu_items").select("category_id,name,description,price")
      .eq("restaurant_id", restaurant.id).eq("is_available", true).order("sort_order").order("name"),
  ]);
  if (categories.error || items.error) throw categories.error || items.error;
  renderMenu(categories.data, items.data);
  if (restaurant.welcome_offer?.trim()) {
    try {
      await enableLoyalty(client, restaurant.welcome_offer);
    } catch {
      get("offer").textContent = "Loyalty signup is temporarily unavailable.";
      get("join").hidden = true;
      get("loyalty").hidden = false;
    }
  }
}

start().catch(() => {
  menuStatus.textContent = "The menu could not load. Refresh to try again.";
});
