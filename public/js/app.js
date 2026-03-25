const $ = (sel, root = document) => root.querySelector(sel);

const CATEGORY_LABELS = {
  mobiles: 'Mobiles',
  tvs: 'TVs',
  vacuums: 'Vacuums',
};

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...opts.headers };
  const r = await fetch(path, { ...opts, headers, credentials: 'include' });
  const text = await r.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!r.ok) {
    const err = new Error(data?.error || r.statusText);
    err.status = r.status;
    err.body = data;
    throw err;
  }
  return data;
}

function formatMoney(cents) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

function showView(name) {
  ['view-home', 'view-login', 'view-register', 'view-cart', 'view-orders'].forEach((id) => {
    $(`#${id}`).classList.toggle('hidden', id !== `view-${name}`);
  });
}

let me = null;

async function refreshUser() {
  try {
    const { user } = await api('/api/auth/me');
    me = user;
  } catch {
    me = null;
  }
  $('#user-label').textContent = me ? me.displayName : '';
  $('#user-label').classList.toggle('hidden', !me);
  $('#btn-login').classList.toggle('hidden', !!me);
  $('#btn-logout').classList.toggle('hidden', !me);
  $('#nav-orders-btn').classList.toggle('hidden', !me);
}

function updateCategoryPills(category) {
  const map = {
    all: $('#pill-all'),
    mobiles: $('#pill-mobiles'),
    tvs: $('#pill-tvs'),
    vacuums: $('#pill-vacuums'),
  };
  Object.values(map).forEach((el) => {
    if (el) el.classList.remove('active');
  });
  if (category && map[category]) {
    map[category].classList.add('active');
  } else if (map.all) {
    map.all.classList.add('active');
  }
}

function categoryTitle(category) {
  if (!category) return 'All products';
  return CATEGORY_LABELS[category] ? `${CATEGORY_LABELS[category]} catalog` : 'Catalog';
}

async function loadProducts(category = null) {
  const url = category ? `/api/products?category=${encodeURIComponent(category)}` : '/api/products';
  const { products } = await api(url);

  updateCategoryPills(category);
  $('#catalog-title').textContent = categoryTitle(category);

  const grid = $('#product-grid');
  grid.innerHTML = '';
  if (!products || products.length === 0) {
    grid.innerHTML = '<p data-testid="products-empty">No products found for this category.</p>';
    return;
  }
  for (const p of products) {
    const el = document.createElement('article');
    el.className = 'card';
    el.dataset.testid = `product-card-${p.id}`;
    el.innerHTML = `
      <img class="product-image" src="${escapeHtml(p.image_url || '/images/placeholder.svg')}" alt="${escapeHtml(p.name)}" data-testid="product-image" loading="lazy" />
      <span class="sku" data-testid="product-category">${escapeHtml((p.category || '').toUpperCase())}</span>
      <span class="sku" data-testid="product-sku">${escapeHtml(p.sku)}</span>
      <h3 data-testid="product-name">${escapeHtml(p.name)}</h3>
      <p class="desc" data-testid="product-desc">${escapeHtml(p.description)}</p>
      <p class="price" data-testid="product-price">${formatMoney(p.price_cents)}</p>
      <p class="sku" data-testid="product-stock">Stock: ${p.stock}</p>
      <button type="button" class="btn btn-primary" data-testid="btn-add-to-cart">Add to cart</button>
    `;
    el.querySelector('[data-testid="btn-add-to-cart"]').addEventListener('click', () => addToCart(p.id));
    grid.appendChild(el);
  }
}

function escapeHtml(s) {
  const d = document.createElement('div');
  d.textContent = String(s ?? '');
  return d.innerHTML;
}

async function addToCart(productId) {
  if (!me) {
    location.hash = '#/login';
    return;
  }
  let qty = 1;
  try {
    const cart = await api('/api/cart');
    const line = cart.items.find((i) => i.productId === productId);
    if (line) qty = line.quantity + 1;
  } catch {
    location.hash = '#/login';
    return;
  }
  await api('/api/cart/items', {
    method: 'PUT',
    body: JSON.stringify({ productId, quantity: qty }),
  });
  await updateCartBadge();
}

async function updateCartBadge() {
  if (!me) {
    $('#cart-badge').textContent = '0';
    return;
  }
  try {
    const cart = await api('/api/cart');
    const n = cart.items.reduce((s, i) => s + i.quantity, 0);
    $('#cart-badge').textContent = String(n);
  } catch {
    $('#cart-badge').textContent = '0';
  }
}

async function renderCart() {
  $('#cart-auth-hint').classList.toggle('hidden', !!me);
  if (!me) {
    $('#cart-empty').classList.remove('hidden');
    $('#cart-table-wrap').classList.add('hidden');
    return;
  }
  const cart = await api('/api/cart');
  const tbody = $('#cart-tbody');
  tbody.innerHTML = '';
  if (cart.items.length === 0) {
    $('#cart-empty').classList.remove('hidden');
    $('#cart-table-wrap').classList.add('hidden');
    return;
  }
  $('#cart-empty').classList.add('hidden');
  $('#cart-table-wrap').classList.remove('hidden');
  $('#cart-subtotal').textContent = formatMoney(cart.subtotalCents);
  for (const line of cart.items) {
    const tr = document.createElement('tr');
    tr.dataset.testid = `cart-row-${line.productId}`;
    tr.innerHTML = `
      <td data-testid="cell-sku">${escapeHtml(line.sku)}</td>
      <td data-testid="cell-name">${escapeHtml(line.name)}</td>
      <td data-testid="cell-price">${formatMoney(line.unitPriceCents)}</td>
      <td><input type="number" min="0" max="${line.stock}" value="${line.quantity}" data-product-id="${line.productId}" data-testid="input-qty" /></td>
      <td><button type="button" class="btn" data-remove="${line.productId}" data-testid="btn-remove">Remove</button></td>
    `;
    tr.querySelector('input').addEventListener('change', async (e) => {
      const q = Number(e.target.value);
      await api('/api/cart/items', {
        method: 'PUT',
        body: JSON.stringify({ productId: line.productId, quantity: q }),
      });
      await renderCart();
      await updateCartBadge();
    });
    tr.querySelector('[data-remove]').addEventListener('click', async () => {
      await api(`/api/cart/items/${line.productId}`, { method: 'DELETE' });
      await renderCart();
      await updateCartBadge();
    });
    tbody.appendChild(tr);
  }
}

async function checkout() {
  const el = $('#checkout-result');
  el.classList.add('hidden');
  el.classList.remove('error', 'success');
  try {
    const res = await api('/api/orders/checkout', { method: 'POST', body: '{}' });
    el.textContent = `Order placed: ${res.order.publicId} - ${formatMoney(res.order.totalCents)}`;
    el.classList.add('success');
    el.classList.remove('hidden');
    await renderCart();
    await updateCartBadge();
  } catch (e) {
    el.textContent = e.body?.error || e.message;
    el.classList.add('error');
    el.classList.remove('hidden');
  }
}

async function renderOrders() {
  const ul = $('#order-list');
  ul.innerHTML = '';
  if (!me) {
    ul.innerHTML = '<li data-testid="orders-login-hint">Log in to see orders.</li>';
    return;
  }
  const { orders } = await api('/api/orders');
  if (orders.length === 0) {
    ul.innerHTML = '<li data-testid="orders-empty">No orders yet.</li>';
    return;
  }
  for (const o of orders) {
    const li = document.createElement('li');
    li.dataset.testid = `order-row-${o.public_id}`;
    li.innerHTML = `
      <strong data-testid="order-id">${o.public_id}</strong>
      - <span data-testid="order-status">${o.status}</span>
      - <span data-testid="order-total">${formatMoney(o.total_cents)}</span>
      <span class="sku" data-testid="order-date">${o.created_at}</span>
    `;
    ul.appendChild(li);
  }
}

function parseCategoryRoute(hashValue) {
  if (!hashValue.startsWith('/category/')) return null;
  const slug = hashValue.replace('/category/', '').trim().toLowerCase();
  if (CATEGORY_LABELS[slug]) return slug;
  return null;
}

function route() {
  const h = (location.hash || '#/').slice(1) || '/';
  if (h === '/login') showView('login');
  else if (h === '/register') showView('register');
  else if (h === '/cart') {
    showView('cart');
    renderCart();
  } else if (h === '/orders') {
    showView('orders');
    renderOrders();
  } else {
    showView('home');
    const category = parseCategoryRoute(h);
    loadProducts(category).catch((err) => {
      console.error(err);
      const grid = $('#product-grid');
      if (grid) {
        grid.innerHTML = `<p data-testid="products-error">Failed to load products: ${escapeHtml(err.message)}</p>`;
      }
    });
  }
}

$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const flash = $('#login-flash');
  flash.classList.add('hidden');
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: $('#login-email').value,
        password: $('#login-password').value,
      }),
    });
    await refreshUser();
    await updateCartBadge();
    location.hash = '#/';
  } catch (err) {
    flash.textContent = err.body?.error || err.message;
    flash.classList.remove('hidden');
    flash.classList.add('error');
  }
});

$('#form-register').addEventListener('submit', async (e) => {
  e.preventDefault();
  const flash = $('#register-flash');
  flash.classList.add('hidden');
  try {
    await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: $('#reg-email').value,
        displayName: $('#reg-name').value,
        password: $('#reg-password').value,
      }),
    });
    await refreshUser();
    await updateCartBadge();
    location.hash = '#/';
  } catch (err) {
    flash.textContent = err.body?.error || err.message;
    flash.classList.remove('hidden');
    flash.classList.add('error');
  }
});

$('#btn-logout').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST', body: '{}' });
  me = null;
  await refreshUser();
  await updateCartBadge();
  location.hash = '#/';
});

$('#btn-login').addEventListener('click', () => {
  location.hash = '#/login';
});

$('[data-testid="nav-catalog"]').addEventListener('click', () => {
  location.hash = '#/';
});

$('[data-testid="nav-mobiles"]').addEventListener('click', () => {
  location.hash = '#/category/mobiles';
});

$('[data-testid="nav-tvs"]').addEventListener('click', () => {
  location.hash = '#/category/tvs';
});

$('[data-testid="nav-vacuums"]').addEventListener('click', () => {
  location.hash = '#/category/vacuums';
});

$('[data-testid="nav-cart"]').addEventListener('click', () => {
  location.hash = '#/cart';
});

$('#nav-orders-btn').addEventListener('click', () => {
  location.hash = '#/orders';
});

$('#btn-checkout').addEventListener('click', () => checkout());

window.addEventListener('hashchange', route);

(async function init() {
  await refreshUser();
  await updateCartBadge();
  route();
})();
