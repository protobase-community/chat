package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// The app's HTTP API as one person uses it: signed in with their password as the sign-in page does, working in the
// workspace as its switcher does, then calling the API with a bearer token, as the test helpers in test/ do.

type app struct {
	url    string
	client *http.Client
}

type person struct {
	userID string
	// The workspace they work in.
	organization string
	headers      http.Header
}

func (a app) call(method, path string, headers http.Header, body any, want int) (*http.Response, []byte, error) {
	var reader io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return nil, nil, err
		}
		reader = bytes.NewReader(encoded)
	}
	request, err := http.NewRequest(method, a.url+path, reader)
	if err != nil {
		return nil, nil, err
	}
	for name, values := range headers {
		request.Header[name] = values
	}
	request.Header.Set("origin", a.url)
	if body != nil {
		request.Header.Set("content-type", "application/json")
	}
	response, err := a.client.Do(request)
	if err != nil {
		return nil, nil, err
	}
	defer response.Body.Close()
	answer, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, nil, err
	}
	if response.StatusCode != want {
		return response, answer, fmt.Errorf("%s %s answered %d: %s", method, path, response.StatusCode, answer)
	}
	return response, answer, nil
}

// signIn answers the headers of `email`'s API requests in their workspace; an empty `organization` is their first.
// Each person comes from their own `address`, which the edge passes on as the last X-Forwarded-For entry, so the app's
// limits per client count each of them apart, as they do for people on their own networks.
func (a app) signIn(email, password, organization, address string) (person, error) {
	from := http.Header{"X-Forwarded-For": {address}}
	response, _, err := a.call("POST", "/api/auth/sign-in/email", from, map[string]string{"email": email, "password": password}, 200)
	if err != nil {
		return person{}, err
	}
	var cookies []string
	for _, cookie := range response.Cookies() {
		cookies = append(cookies, cookie.Name+"="+cookie.Value)
	}
	session := http.Header{"Cookie": {strings.Join(cookies, "; ")}, "X-Forwarded-For": {address}}

	if organization == "" {
		_, answer, err := a.call("GET", "/api/auth/organization/list", session, nil, 200)
		if err != nil {
			return person{}, err
		}
		var organizations []struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(answer, &organizations); err != nil {
			return person{}, err
		}
		if len(organizations) == 0 {
			return person{}, fmt.Errorf("%s is a member of no workspace", email)
		}
		organization = organizations[0].ID
	}
	if _, _, err := a.call("POST", "/api/auth/organization/switch", session, map[string]string{"organizationId": organization}, 200); err != nil {
		return person{}, err
	}

	_, answer, err := a.call("GET", "/api/auth/token", session, nil, 200)
	if err != nil {
		return person{}, err
	}
	var token struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(answer, &token); err != nil {
		return person{}, err
	}
	userID, err := subject(token.Token)
	if err != nil {
		return person{}, err
	}
	return person{userID: userID, organization: organization, headers: http.Header{"Authorization": {"Bearer " + token.Token}, "X-Forwarded-For": {address}}}, nil
}

// subject is the user id a token names, read without checking its signature, which only the app does.
func subject(token string) (string, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return "", fmt.Errorf("the token is no JWT")
	}
	claims, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", err
	}
	var payload struct {
		Sub string `json:"sub"`
	}
	if err := json.Unmarshal(claims, &payload); err != nil {
		return "", err
	}
	if payload.Sub == "" {
		return "", fmt.Errorf("the token names no user")
	}
	return payload.Sub, nil
}

func (a app) directMessage(p person, with string) (int64, error) {
	_, answer, err := a.call("POST", "/api/v1/direct_messages", p.headers, map[string]any{"member_ids": []string{with}}, 201)
	if err != nil {
		return 0, err
	}
	var created struct {
		ID int64 `json:"id"`
	}
	return created.ID, json.Unmarshal(answer, &created)
}

func (a app) ticket(p person) (ticket, error) {
	_, answer, err := a.call("POST", "/api/relay/ticket", p.headers, map[string]any{}, 200)
	if err != nil {
		return ticket{}, err
	}
	var t ticket
	return t, json.Unmarshal(answer, &t)
}

// liveToken reads `path` as a page does with `Prefer: <prefer>`, such as `live`, and answers the live token of the read.
func (a app) liveToken(p person, path, prefer string) (string, error) {
	headers := p.headers.Clone()
	headers.Set("Prefer", prefer)
	response, _, err := a.call("GET", path, headers, nil, 200)
	if err != nil {
		return "", err
	}
	token := response.Header.Get("Protobase-Live")
	if token == "" {
		return "", fmt.Errorf("GET %s gave no live token", path)
	}
	return token, nil
}

// post sends a message to a channel or a direct message, `place` naming which, and answers its id.
func (a app) post(p person, place map[string]any, body string) (int64, error) {
	message := map[string]any{"body": body, "mentions": []string{}}
	for field, value := range place {
		message[field] = value
	}
	_, answer, err := a.call("POST", "/api/v1/messages", p.headers, message, 201)
	if err != nil {
		return 0, err
	}
	var created struct {
		ID int64 `json:"id"`
	}
	return created.ID, json.Unmarshal(answer, &created)
}
