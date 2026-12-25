from django.http import HttpResponse
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.classroom.feedback import (
    exercise_focus,
    grades_csv,
    received_feedback,
    save_feedback,
    teacher_feedback,
    teacher_focus,
)
from apps.classroom.services import (
    add_member,
    classroom_students,
    community_detail,
    create_community,
    delete_community,
    get_community,
    join_community,
    list_communities,
    person_payload,
    regenerate_join_code,
    remove_member,
    search_people,
    set_community_focus,
    set_community_hidden,
    set_community_paste,
    set_community_subject,
    set_community_translation,
    set_member_focus,
    set_member_paste,
    set_member_translation,
    student_projects,
)
from apps.http import client_ip, current_user, object_body
from config.errors import DomainError


class CommunityListView(APIView):
    def get(self, request: Request) -> Response:
        include_hidden = request.query_params.get("include_hidden") in {"1", "true"}
        return Response(
            {"results": list_communities(current_user(request), include_hidden=include_hidden)}
        )

    def post(self, request: Request) -> Response:
        community = create_community(
            current_user(request),
            object_body(request.data),
            client_ip(request),
        )
        return Response(community_detail(community), status=201)


class CommunityJoinView(APIView):
    def post(self, request: Request) -> Response:
        joined = join_community(
            current_user(request), object_body(request.data), client_ip(request)
        )
        return Response(joined, status=201)


class CommunityCodeView(APIView):
    def post(self, request: Request, community_id) -> Response:
        community = regenerate_join_code(current_user(request), community_id, client_ip(request))
        return Response(community_detail(community))


class CommunityDetailView(APIView):
    def get(self, request: Request, community_id) -> Response:
        return Response(community_detail(get_community(current_user(request), community_id)))

    def patch(self, request: Request, community_id) -> Response:
        data = object_body(request.data)
        user = current_user(request)
        address = client_ip(request)
        community = None
        if "translation_enabled" in data:
            community = set_community_translation(
                user, community_id, data.get("translation_enabled"), address
            )
        if "paste_enabled" in data:
            community = set_community_paste(user, community_id, data.get("paste_enabled"), address)
        if "focus_watch" in data or "focus_limit" in data:
            community = set_community_focus(user, community_id, data, address)
        if "subject" in data:
            community = set_community_subject(user, community_id, data.get("subject"), address)
        if "hidden" in data:
            community = set_community_hidden(user, community_id, data.get("hidden"), address)
        if community is None:
            raise DomainError("Indica el acceso que quieres cambiar.")
        return Response(community_detail(community))

    def delete(self, request: Request, community_id) -> Response:
        delete_community(current_user(request), community_id, client_ip(request))
        return Response(status=204)


class MemberListView(APIView):
    def post(self, request: Request, community_id) -> Response:
        data = object_body(request.data)
        member = add_member(
            current_user(request),
            community_id,
            data.get("user_id"),
            client_ip(request),
        )
        return Response(person_payload(member), status=201)


class MemberDetailView(APIView):
    def patch(self, request: Request, community_id, user_id: int) -> Response:
        data = object_body(request.data)
        user = current_user(request)
        address = client_ip(request)
        community = None
        if "translation_enabled" in data:
            community = set_member_translation(
                user, community_id, user_id, data.get("translation_enabled"), address
            )
        if "paste_enabled" in data:
            community = set_member_paste(
                user, community_id, user_id, data.get("paste_enabled"), address
            )
        if "focus_watch" in data:
            community = set_member_focus(
                user, community_id, user_id, data.get("focus_watch"), address
            )
        if community is None:
            raise DomainError("Indica el acceso que quieres cambiar.")
        return Response(community_detail(community))

    def delete(self, request: Request, community_id, user_id: int) -> Response:
        remove_member(current_user(request), community_id, user_id, client_ip(request))
        return Response(status=204)


class ClassroomStudentListView(APIView):
    def get(self, request: Request) -> Response:
        return Response({"results": classroom_students(current_user(request))})


class ClassroomStudentProjectsView(APIView):
    def get(self, request: Request, user_id: int) -> Response:
        return Response(student_projects(current_user(request), user_id))


class ExerciseFeedbackView(APIView):
    def get(self, request: Request, kind: str, exercise_id) -> Response:
        user = current_user(request)
        return Response(
            {
                "feedback": teacher_feedback(user, kind, exercise_id),
                "focus": teacher_focus(user, kind, exercise_id),
            }
        )

    def put(self, request: Request, kind: str, exercise_id) -> Response:
        saved = save_feedback(
            current_user(request),
            kind,
            exercise_id,
            object_body(request.data),
            client_ip(request),
        )
        return Response({"feedback": saved})


class ClassroomGradesView(APIView):
    def get(self, request: Request) -> HttpResponse:
        community = request.query_params.get("community", "")
        filename, body = grades_csv(
            current_user(request),
            community if isinstance(community, str) else "",
            str(request.query_params.get("lang", "es")),
        )
        response = HttpResponse(body, content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response


class ExerciseFocusView(APIView):
    def post(self, request: Request, kind: str, exercise_id) -> Response:
        focus = exercise_focus(current_user(request), kind, exercise_id, object_body(request.data))
        return Response({"focus": focus})


class MyFeedbackView(APIView):
    def get(self, request: Request) -> Response:
        return Response(received_feedback(current_user(request), request.query_params))


class PeopleSearchView(APIView):
    def get(self, request: Request) -> Response:
        people = search_people(
            current_user(request),
            request.query_params.get("q", ""),
            request.query_params.get("community"),
        )
        return Response({"results": people})
