const axios = require('axios');

(async () => {
  try {
    const instance = axios.create({ baseURL: 'http://localhost:3001/api' });
    // login as demo customer
    const login = await instance.post('/auth/login', {
      email: 'john.doe@example.com',
      password: 'Customer@123456',
    });
    console.log('login', login.data);
    const token = login.data.accessToken;
    instance.defaults.headers.Authorization = `Bearer ${token}`;


    const accounts = await instance.get('/accounts');
    console.log('accounts', accounts.data);
    const summary = await instance.get('/accounts/summary');
    console.log('summary', summary.data);
  } catch (err) {
    console.error('caught error', err);
    if (err && err.response) {
      console.error('response status', err.response.status);
      console.error('response headers', err.response.headers);
      console.error('response data', err.response.data);
    }
    if (err && err.stack) {
      console.error(err.stack);
    }
  }
})();